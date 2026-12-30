/**
 * Saltwind Highway world on the public `@aura3d/engine` surface: a procedural sunset sky dome, a footprint-filtered ocean,
 * stratified coastal cliffs, guardrails, the road ribbon, kickers and roofline shortcuts (`geometry.dynamic` + `material.custom`),
 * relay gates, data cells and hazards, the sculpted classic GT roadster with 4 independent wheels, and every traffic and lineup
 * vehicle in `batched.mesh`es (`art/proceduralModels.ts`, `PORTING-NOTES.md`).
 */
import {
  batched, camera, cameras, defineAuraAssets, effects, environments, geometry, group, instances, lights, lookHdriUrl, material, model, primitives, scene, surfaces, text3D,
  type AuraApp, type AuraMaterialSpec, type AuraTrailOptions, type AuraTransformSpec
} from "@aura3d/engine";
import { createFlipbookAtlas, createImpactRig } from "@aura3d/engine/game";
import { labCameraOptions, readLabFlags } from "../shared/lab-flags";
import { SALTWIND_LOOK, SALTWIND_PALETTE, directionFromAngles, lookModeFrom, type SaltwindLookRow } from "./art/look";
import { SPRAY_POINTS, sprayAmount, sprayWind } from "./art/spray";
import { Roadside, type WaveSite } from "./roadside";
import { pageGroundFxTier } from "../shared/ground-fx";
import { ROTOR_BLADES, landmarkPlacements, rotorAngle, type LandmarkKind, type LandmarkPlacement } from "./art/landmarks";
import {
  PROCEDURAL_TRAFFIC_KEYS,
  createCoastalViaductNode,
  createHeadlandLighthouseNodes,
  createRoadsideDinerNodes,
  createSaltwindMaterialPalette,
  createSuspensionBridgeTowerNode,
  getProceduralSceneryLibrary,
  getProceduralTrafficVehicle,
  type ProceduralGroupGeometry,
  type ProceduralTrafficKey
} from "./art/proceduralModels";
import { createBodyLean } from "./art/lean";
import {
  HERO_IDOL_TRACK_X, HERO_RIM_PITCH, IDOL_TRAFFIC_HUBS, TRAFFIC_SPOKES, TREAD_PITCH, blurAmount, buildAlloyRimMesh, buildBlurDiscMesh,
  buildTreadTyreMesh, drawnStep, overlayWheelTransforms, rollStep, steerStep, type WheelHub, type WheelInstance, writeWheelMatrices
} from "./art/wheels";
import {
  IDOL_DINER, IDOL_HERO_BODY, IDOL_HERO_BODY_SCALE, IDOL_HERO_BODY_Y, IDOL_HERO_BODY_Z, IDOL_HERO_WHEEL_SCALE, IDOL_LIGHTHOUSE, IDOL_LIGHTHOUSE_LANTERN, IDOL_TOWNHOUSES, IDOL_VIADUCT, IDOL_VILLAS, idolAsset, idolBounds, idolEnabled, idolVehicleKey, type IdolModelRef
} from "./art/idol";
import { MESHY_ASSETS } from "../../apps/showcase-roadster-hours-port/src/meshy-assets";
import { DRIVER_HEIGHT, IDOL_DRIVER, STEERING_WHEEL_RADIUS, STEERING_WHEEL_TILT, createDriverAnimator, driverPose, driverSeatFrame, driverWorldTransform, steeringWheelAngle } from "./art/driver";
import { loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import { quatMul as rigQuatMul, quatRotateVec, quaternionFromEulerZYX, quaternionToEulerZYX } from "./roadsterRig";
import { SIGN_DEPTH, SIGN_DROP, SIGN_LETTER_SPACING, SIGN_SIZE, signOrigin, signSpan, signText } from "./art/signs";
import { SALTWIND_LUT_INTENSITY } from "./art/lut";
import { createShotDirector, orbitEye, type ShotFrame } from "./art/shots";
import { createGroundRushFrame, groundRushFrame, type GroundRushFrame } from "./art/groundRush";
import { centerCalmFor } from "./shaders";
import { NITRO_TRAIL, SKID_INTERVAL, fxForEvents, registerSaltwindFx, type SaltwindFxKind } from "./art/fx";
import { levelLayout, roadProfile as courseProfile, trafficPiece, pieceSpec, type Level, type RoadSample } from "./course";

/**
 * Drawn bank (rad): the course bank up to ~63 deg, then eased toward VIEW_BANK_MAX (80 deg). The Redline inversion banks
 * the sim's road to 135 deg; drawn that way the road folds over its own edges, so the canyon walls (and the chase eye riding
 * the road normal) ended up inside each other (GPU QA, Nov 18: camera in the cliff for ~1 s). Render only: the sim keeps its
 * bank (suction scoring), and Sunbreak (1.2) and Halo (1.38) draw within 0.07 rad of theirs.
 */
export const VIEW_BANK_MAX = 1.4;
const VIEW_BANK_KNEE = 1.1;
export function viewBank(bank: number): number {
  const b = Math.abs(bank);
  if (b <= VIEW_BANK_KNEE) return bank;
  return Math.sign(bank) * (VIEW_BANK_KNEE + (VIEW_BANK_MAX - VIEW_BANK_KNEE) * Math.tanh((b - VIEW_BANK_KNEE) / (VIEW_BANK_MAX - VIEW_BANK_KNEE)));
}
/** The course profile as drawn (bank through `viewBank`); every render-side road frame in this module reads this one. */
export function roadProfile(level: Level, s: number): RoadSample {
  const p = courseProfile(level, s);
  return p.bank === 0 ? p : { ...p, bank: viewBank(p.bank) };
}
import { CAR_GROUPS, CAR_FOR_PIECE, carGroup, carNativeSize, type CarGroup, type CarKey } from "./cars";
import { LEVELS } from "./data";
import { hexLinear, lookFor, type Look } from "./look";
import { beamSpec, blobFadeFor, blobSpec, citySpec, coveWaterSpec, SPARK_PLUME, plumeSpec, spraySpec, rampSpec, roadSpec, seagullSpec, skySpec, solidSpec, strataSpec, surfAmount, surfSpeedFor, terrainSpec, towerSpec, townSpec, waterSpec, type FogLook } from "./materials";
import {
  ROADSTER_FRONT_Z, ROADSTER_HALF_H, ROADSTER_HEIGHT, ROADSTER_HALF_L, ROADSTER_HALF_W, ROADSTER_REAR_Z, ROADSTER_TRACK_X, ROADSTER_WHEEL_RADIUS, ROADSTER_WHEEL_WIDTH,
  composeChassisEuler, computeWheelWorldPose, getRoadsterRigGeometries, type RoadsterMesh
} from "./roadsterRig";
import type { Run, RunEvent as SimEvent, TrafficCar } from "./sim";

import { createCameraDirector, type CameraFrame } from "./camera";

export { hexLinear };

type Scene = ReturnType<typeof scene>;
type Vec3 = [number, number, number];
type LocalBox = { min: readonly number[]; max: readonly number[] };

const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);
/** Spoke-blur disc opacities, picked by `blurAmount` (rolling-wheels pass, art/wheels.ts). */
const HERO_BLUR_MATERIALS = [0.22, 0.4, 0.58].map((opacity) => material.pbr({ color: "#8f949c", roughness: 0.55, metallic: 0.4, clearcoat: 0, sheen: 0, opacity }));
const hexString = (hex: number): string => `#${hex.toString(16).padStart(6, "0")}`;

/** World position of road point (s, lateral l) at height `h` above the surface (the game's `dd`). */
/**
 * The chase camera's wanted eye and look-at points for a frame (the engine chase rig follows them exactly; only the fov
 * lags): the eye trails the car along the road by a speed-scaled distance, the look-at point leads it. Shared by the
 * runtime and tests/unit/roadster-hours-port/camera-hud.test.ts, which projects the car through it.
 *
 * HUD-safe framing (GPU QA F2): with `hudSafe`, if the car's rear-bottom corner would project inside the bottom dash band
 * (an airborne descent, or a landing on a steep upslope, tilts the camera up), the look-at point is pitched down about
 * the eye just enough to keep it above the band. Render only: the sim and replays never read the camera.
 */
export function chaseWant(
  level: Level,
  run: Pick<Run, "s" | "v" | "l" | "h">,
  cam: Pick<CameraFrame, "eyeL" | "eyeH" | "lookL" | "lookH">,
  rowLook: boolean,
  o: { readonly offCentre: number; readonly eyeDrop: number; readonly lookLift: number; readonly chaseBack: number },
  hudSafe?: { readonly fovDeg: number; readonly bottomFrac: number },
  traffic: readonly Pick<TrafficCar, "s" | "l" | "boxes" | "active">[] = []
): { readonly eye: Vec3; readonly look: Vec3; readonly eyeS: number; readonly up: Vec3 } {
  const back = o.chaseBack + (run.v / 74) * (rowLook ? 0.7 : 1.6);
  const eyeS = run.s - back;
  const eyeL = cam.eyeL + o.offCentre;
  // camera heights are above the ramp-free road base (`cameraRun`) and lifted along the banked road normal (the original's
  // camera frame): over a ramp lip the eye no longer drops by the ramp height in one frame, and on the suction banks
  // (Redline inverts to 135 deg) it stays on the driving side of the road instead of under it. The floor keeps it clear of
  // decks, kickers, lineup vehicles and traffic (Saltwind camera QA, Nov 18).
  const eyeBaseH = Math.max(cam.eyeH - o.eyeDrop, eyeFloor(level, eyeS, eyeL, traffic));
  const eye = roadPointUp(level, eyeS, eyeL, eyeBaseH - roadProfile(level, eyeS).ramp);
  const lookS = run.s + (rowLook ? 9 + (run.v / 74) * 2.5 : 12 + (run.v / 74) * 5);
  let look = roadPointUp(level, lookS, cam.lookL, cam.lookH + o.lookLift - roadProfile(level, lookS).ramp);
  // HUD-safe pitch works in world vertical: off the banks only (on a bank the car is on the road and the frame rolls)
  if (hudSafe && Math.abs(roadProfile(level, run.s).bank) < 0.35) look = hudSafeLook(eye, look, roadPoint(level, run.s - HUD_SAFE_CAR_REAR, run.l, run.h), hudSafe.fovDeg, hudSafe.bottomFrac);
  return { eyeS, eye, look, up: roadNormal(level, run.s) };
}

/** The run as the chase director sees it: height above the ramp-free road base, which stays continuous over a ramp lip
 * (the sim's `h` is above the ramped surface and jumps by the ramp height where the ramp ends). */
export function cameraRun<R extends Pick<Run, "s" | "l" | "h" | "v" | "grounded" | "phase" | "boosting" | "nitro">>(level: Level, run: R): Pick<Run, "l" | "h" | "v" | "grounded" | "phase" | "boosting" | "nitro"> {
  return { l: run.l, h: run.h + roadProfile(level, run.s).ramp, v: run.v, grounded: run.grounded, phase: run.phase, boosting: run.boosting, nitro: run.nitro };
}

/** Clearance (m) the chase eye keeps above any drivable top it passes over. */
export const EYE_CLEARANCE = 0.9;

/**
 * Lowest chase-eye height (m above the ramp-free road base) at road position (s, l): above the ramp ribbon, kicker wedges,
 * roofline-shortcut decks, lineup vehicles and live traffic by `EYE_CLEARANCE`. Each floor falls off 1:1 with the distance
 * outside its footprint, so the floor (and an eye resting on it) moves continuously; it never acts at the normal chase height
 * on the open road.
 */
export function eyeFloor(level: Level, s: number, l: number, traffic: readonly Pick<TrafficCar, "s" | "l" | "boxes" | "active">[] = []): number {
  let floor = -Infinity;
  const top = (s0: number, s1: number, l0: number, l1: number, h: number): void => {
    const d = Math.hypot(Math.max(s0 - s, s - s1, 0), Math.max(l0 - l, l - l1, 0));
    if (h + EYE_CLEARANCE - d > floor) floor = h + EYE_CLEARANCE - d;
  };
  const w = level.width;
  for (const [a, b, h] of level.ramps) {
    if (s < a - 2 || s > b + h + 2) continue;
    if (s <= b) top(s, s, -w, w, roadProfile(level, s).ramp);
    else top(b, b, -w, w, h);
  }
  for (const lineup of level.lineups) {
    const k = lineup.kicker;
    if (s < k.s - 2 || s > k.s + k.len + k.h + 2) continue;
    const ss = Math.min(Math.max(s, k.s), k.s + k.len), t = (ss - k.s) / k.len;
    top(ss, ss, -k.w, k.w, k.h * t * t);
  }
  for (const sc of level.shortcuts) top(sc.start, sc.end, sc.l - 5.5, sc.l + 5.5, sc.height);
  for (const v of levelLayout(level).vehicles) {
    if (s < v.s0 - 8 || s > v.s1 + 8) continue;
    for (const b of v.boxes) top(b.s0, b.s1, b.l0, b.l1, b.y1);
  }
  for (const car of traffic) {
    if (!car.active || Math.abs(car.s - s) > 20) continue;
    for (const b of car.boxes) top(b.s0 + car.s, b.s1 + car.s, b.l0 + car.l, b.l1 + car.l, b.y1);
  }
  return floor;
}

/** Height (m) of a hazard column as drawn: vents are 5 m pulsing cylinders, barrier pylons 1.6 m. */
export const hazardTop = (h: { readonly type: string }): number => (h.type === "vent" ? 5 : 1.6);
/**
 * A vent blows (and its 5 m column shows) exactly while the sim's vent hitbox is live (sim.ts hazard loop:
 * `sin(time * 1.6 + s) > -0.35`). GPU QA (Nov 18): the column was always drawn, so in its off phase the car drove through it.
 */
export const ventActive = (time: number, hazardS: number): boolean => Math.sin(time * 1.6 + hazardS) > -0.35;

/** Unit road normal at `s`: world up rolled by the bank (the original's camera and car "up", fixture game-qAzJLoNH.js:597). */
export function roadNormal(level: Level, s: number): Vec3 {
  const p = roadProfile(level, s);
  return [-Math.sin(p.bank) * Math.cos(p.heading), Math.cos(p.bank), -Math.sin(p.bank) * Math.sin(p.heading)];
}

/** Road point (s, l) lifted `h` along the banked road normal; equals `roadPoint` wherever the road is not banked. */
export function roadPointUp(level: Level, s: number, l: number, h: number): Vec3 {
  const p = roadPoint(level, s, l, 0), n = roadNormal(level, s);
  return [p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h];
}

/** Relay-gate bar height (m): 12 m, raised where the route's flight line crosses the gate near that height. */
export const GATE_BAR_RAISED: Readonly<Record<string, readonly number[]>> = { redline: [1], halo: [3] };
export function gateBarHeight(level: Level, gateIndex: number): number {
  return GATE_BAR_RAISED[level.id]?.includes(gateIndex) ? 20 : 12;
}

/** World centre of the player car: `lift` m along the banked road normal above its contact point at height `run.h`. */
export function carCentre(level: Level, run: Pick<Run, "s" | "l" | "h">, lift: number): Vec3 {
  const p = roadPoint(level, run.s, run.l, run.h), n = roadNormal(level, run.s);
  return [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift];
}

/** Camera up eased toward `target` at 7/s (the original's `M.up.lerp(h2, 1 - exp(-7 dt))`), renormalised. */
export function easeUp(up: Vec3, target: Vec3, dt: number): Vec3 {
  const k = 1 - Math.exp(-7 * Math.max(0, dt));
  const v: Vec3 = [up[0] + (target[0] - up[0]) * k, up[1] + (target[1] - up[1]) * k, up[2] + (target[2] - up[2]) * k];
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Distance (m) behind the car's centre to its rear bottom corner, the point kept above the dash band. */
export const HUD_SAFE_CAR_REAR = 2.2;
/** Fraction of the viewport height the bottom dash band covers at 720p (index.html `#dash`: 16 px + ~101 px) plus a margin. */
export const HUD_SAFE_BOTTOM_FRAC = (16 + 101 + 8) / 720;
/** Portrait chase fov (deg, vertical): the narrow frame widens so the road ahead still reads. */
export const PORTRAIT_FOV = 70;
/**
 * Height (px at 390x844) of the portrait bottom stack in index.html: dash, docked route bar, and the shared toast / coach
 * line (two lines high, touch buttons included) plus a margin; the car's rear stays above it (portrait HUD QA, Nov 19).
 */
export const HUD_SAFE_PORTRAIT_PX = 186;
/** The HUD-safe framing for a viewport aspect (width / height): fov and the bottom band the car stays above. */
export function hudSafeFor(aspect: number, fovKick: number): { readonly fovDeg: number; readonly bottomFrac: number } {
  return aspect < 1 ? { fovDeg: PORTRAIT_FOV + fovKick, bottomFrac: HUD_SAFE_PORTRAIT_PX / 844 } : { fovDeg: 58 + fovKick, bottomFrac: HUD_SAFE_BOTTOM_FRAC };
}

/** Pitch `look` down about `eye` (keeping its distance) until `p` projects above the bottom `bottomFrac` of the screen. */
export function hudSafeLook(eye: Vec3, look: Vec3, p: Vec3, fovDeg: number, bottomFrac: number): Vec3 {
  const f0: Vec3 = [look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]];
  const dist = Math.hypot(f0[0], f0[1], f0[2]);
  if (dist < 1e-6) return look;
  const d: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  // vertical angles (elevation) of the forward vector and of the car point, measured in the camera's vertical plane
  const horiz = (v: Vec3) => Math.hypot(v[0], v[2]);
  const fwdEl = Math.atan2(f0[1], horiz(f0));
  const carEl = Math.atan2(d[1], horiz(d));
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  // lowest allowed elevation below the forward axis for a point near the screen centre column
  const allowed = Math.atan((1 - 2 * bottomFrac) * tanHalf);
  const below = fwdEl - carEl;
  if (below <= allowed) return look;
  const el = fwdEl - (below - allowed);
  const h = horiz(f0);
  const k = h > 1e-9 ? (dist * Math.cos(el)) / h : 0;
  return [eye[0] + f0[0] * k, eye[1] + dist * Math.sin(el), eye[2] + f0[2] * k];
}

export function roadPoint(level: Level, s: number, l: number, h = 0): Vec3 {
  const p = roadProfile(level, s);
  const a = Math.sqrt(1 + p.dx * p.dx);
  return [p.x + (l * Math.cos(p.bank)) / a, p.y + l * Math.sin(p.bank) + h, p.z + (l * Math.cos(p.bank) * p.dx) / a];
}

interface MeshData { positions: number[]; normals: number[]; uvs: number[]; indices: number[] }
const emptyMesh = (): MeshData => ({ positions: [], normals: [], uvs: [], indices: [] });

function strip(
  level: Level, s0: number, s1: number, step: number, laterals: readonly number[],
  height: (s: number, l: number) => number, solid: (sMid: number) => boolean, uvScale: number
): MeshData {
  const m = emptyMesh();
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const bank = roadProfile(level, s).bank;
    for (const l of laterals) {
      m.positions.push(...roadPoint(level, s, l, height(s, l)));
      m.normals.push(-Math.sin(bank), Math.cos(bank), 0);
      m.uvs.push(l / uvScale, s);
    }
  }
  const cols = laterals.length;
  for (let i = 0; i < n; i++) {
    const mid = s0 + ((s1 - s0) * (i + 0.5)) / n;
    if (!solid(mid)) continue;
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c, b = a + 1, d = a + cols, e = d + 1;
      m.indices.push(a, d, b, b, d, e);
    }
  }
  return m;
}

/** Lab camera depth (`?depth=reversed|logarithmic|standard`): defaults to `"reversed"` on GU47 (`?depth=standard` opts out). */
const labCameraDepth = (defaultReversed: boolean): { depth?: { mode: "reversed" | "logarithmic"; allowFallback: true } } =>
  (globalThis as { __A3D_LAB_CAMERA_OPTIONS__?: { depth?: { mode: "reversed" | "logarithmic"; allowFallback: true } } }).__A3D_LAB_CAMERA_OPTIONS__
  ?? labCameraOptions(readLabFlags(), defaultReversed ? "reversed" : undefined);
const dyn = (m: MeshData) => geometry.dynamic({ positions: f32(m.positions), normals: f32(m.normals), uvs: f32(m.uvs), indices: Uint32Array.from(m.indices) });
const dynRig = (m: RoadsterMesh) => geometry.dynamic({ positions: m.positions, normals: m.normals, uvs: m.uvs, indices: m.indices });
const dynProc = (m: ProceduralGroupGeometry) => geometry.dynamic({ positions: m.positions, normals: m.normals, uvs: m.uvs, indices: m.indices });

const inGap = (level: Level, s: number): boolean => level.gaps.some(([a, b]) => s > a && s < b);

/* ------------------------------------------------------------------ procedural terrain */

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x: number, y: number, seed: number): number {
  let amp = 0.5, sum = 0, f = 1;
  for (let i = 0; i < 4; i++) { sum += amp * noise2(x * f, y * f, seed + i * 7); f *= 2.03; amp *= 0.5; }
  return sum;
}
const clampUnit = (x: number): number => Math.max(0, Math.min(1, x));
const sstep = (e0: number, e1: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** Smooth normals for a (rows x cols) grid whose columns increase with lateral x and rows with arc s (so +Y is up). */
function gridNormals(positions: readonly number[], rows: number, cols: number): number[] {
  const normals = new Array<number>(positions.length).fill(0);
  const at = (r: number, c: number): Vec3 => { const i = (r * cols + c) * 3; return [positions[i]!, positions[i + 1]!, positions[i + 2]!]; };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = at(Math.max(0, r - 1), c), b = at(Math.min(rows - 1, r + 1), c), l = at(r, Math.max(0, c - 1)), rr = at(r, Math.min(cols - 1, c + 1));
    const dr: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dc: Vec3 = [rr[0] - l[0], rr[1] - l[1], rr[2] - l[2]];
    let nx = dc[1] * dr[2] - dc[2] * dr[1], ny = dc[2] * dr[0] - dc[0] * dr[2], nz = dc[0] * dr[1] - dc[1] * dr[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const i = (r * cols + c) * 3;
    normals[i] = nx; normals[i + 1] = ny; normals[i + 2] = nz;
  }
  return normals;
}

function gridIndices(rows: number, cols: number, solid: (rowMid: number) => boolean): number[] {
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    if (!solid(r)) continue;
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  return indices;
}

const OFFSETS = [0.35, 1.0, 2.2, 3.8, 6, 9, 13, 18, 25, 34, 46, 62, 84, 112];

/** Absolute terrain height at arc position `s`, distance `d` from the road edge on side `sign`, for a sea embankment or a rock cliff. */
export function flankY(level: Level, look: Look, sign: -1 | 1, kind: "sea" | "cliff" | "hills", seed: number, s: number, d: number, ignoreBank = false): number {
  const prof = roadProfile(level, s);
  const edgeY = prof.y + sign * level.width * Math.sin(prof.bank);
  const cliffH = 30 + 26 * fbm2(s * 0.006, 3.1, seed) + 8 * Math.sin(s * 0.0031 + seed);
  const edgeBlend = 1 - sstep(0, 10, d);
  let y = prof.y + (edgeY - prof.y) * edgeBlend;
  const n = fbm2(s * 0.05 + d * 0.11, d * 0.07, seed + 11);
  // On a steep bank the driving side faces the low edge: a cliff rising there walls in the road and the chase eye that rides
  // the road normal (GPU QA, Nov 18: camera inside the Redline canyon wall through the inversion). The low side's ground
  // falls away instead, blending in from a 30 deg bank to a 57 deg one.
  const lowSide = !ignoreBank && sign * Math.sin(prof.bank) < 0 ? sstep(0.5, 1.0, Math.abs(prof.bank)) : 0;
  if (lowSide > 0 && kind !== "sea") {
    const drop = -0.3 - 40 * Math.pow(sstep(0.5, 15, d), 0.75) + (n - 0.5) * 3.2 * sstep(1, 9, d);
    const keep = flankY(level, look, sign, kind, seed, s, d, true);
    return keep + (y + drop - keep) * lowSide;
  }
  if (kind === "sea") {
    const fall = sstep(0.5, look.style === "skyway" ? 5 : 15, d);
    y += -0.3 - (prof.y + 10) * Math.pow(fall, 0.75) + (n - 0.5) * 3.2 * sstep(1, 9, d);
  } else if (kind === "hills") {
    const rise = 1.5 + 0.17 * d;
    y += 0.2 + rise * sstep(0.3, 6, d) + (fbm2(s * 0.02 + d * 0.03, d * 0.02 + 4, seed + 29) - 0.45) * 22 * sstep(10, 90, d) + (n - 0.5) * 3 * sstep(2, 14, d);
  } else {
    const wall = Math.pow(sstep(0.4, look.style === "canyon" ? 20 : 26, d), 0.7);
    const ridge = fbm2(d * 0.07 + 5, s * 0.018, seed + 29) * 20 * sstep(10, 60, d);
    y += 0.1 + cliffH * wall + ridge + (n - 0.5) * 5.5 * sstep(2, 14, d);
  }
  return y;
}

/** One flank of the road: sea-side embankment that drops to the water, or a rock cliff that rises. */
function flank(level: Level, look: Look, sign: -1 | 1, kind: "sea" | "cliff" | "hills", seed: number): MeshData {
  const step = 5;
  const s0 = -40, s1 = level.length + 140;
  const rows = Math.ceil((s1 - s0) / step) + 1;
  const ds = sign < 0 ? [...OFFSETS].reverse() : OFFSETS;
  const cols = ds.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r < rows; r++) {
    const s = s0 + r * step;
    for (const d of ds) {
      const [x, , z] = roadPoint(level, s, sign * (level.width + d), 0);
      positions.push(x, flankY(level, look, sign, kind, seed, s, d), z);
      uvs.push(d, s);
    }
  }
  return { positions, normals: gridNormals(positions, rows, cols), uvs, indices: gridIndices(rows, cols, () => true) };
}

/** Rocks on the sea side that waves burst against: the sea stacks, the lighthouse rock, and the foot of the cliff every ~120 m. */
export function waveSites(level: Level, look: Look): WaveSite[] {
  if (look.style !== "coast" || !look.row) return [];
  const site = (s: number, l: number, radius: number, height: number, cliff: boolean): WaveSite => {
    const [x, , z] = roadPoint(level, s, l, 0), road = roadPoint(level, s, 0, 0), d = Math.hypot(road[0] - x, road[2] - z) || 1;
    return { s, x, z, radius, height, inland: [(road[0] - x) / d, (road[2] - z) / d], cliff };
  };
  const out = landmarkPlacements("sea-stack", level.length, level.width, look.seaSide, level.seed).map((p, i) => site(p.s, p.l, p.size[0] * 0.6, 15 + ((i * 7) % 4) * 2, false));
  out.push(site(Math.min(level.length - 260, 2520), look.seaSide * (level.width + 95), 20, 19, false));
  for (let s = 95, i = 0; s < level.length; s += 105 + ((i * 53) % 40), i++) {
    // On the suction banks the road's own edge hides the foot of the cliff.
    if (Math.abs(roadProfile(level, s).bank) > 0.2) continue;
    let d = 2;
    while (d < 60 && flankY(level, look, look.seaSide, "sea", level.seed, s, d) > 0) d += 0.5;
    // Seen from the road only above the guardrail, so these climb a little past it.
    out.push(site(s, look.seaSide * (level.width + d), 5 + (i % 3), roadProfile(level, s).y + 2 + ((i * 5) % 4), true));
  }
  return out;
}

/* ------------------------------------------------------------------ guardrails, towers */

function appendBox(m: MeshData, c: Vec3, h: Vec3): void {
  const base = m.positions.length / 3;
  const faces: [Vec3, Vec3, Vec3][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]
  ];
  faces.forEach(([n, u, v], f) => {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      m.positions.push(c[0] + (n[0] + u[0] * su + v[0] * sv) * h[0], c[1] + (n[1] + u[1] * su + v[1] * sv) * h[1], c[2] + (n[2] + u[2] * su + v[2] * sv) * h[2]);
      m.normals.push(n[0], n[1], n[2]);
      m.uvs.push((su + 1) / 2, (sv + 1) / 2);
    }
    const o = base + f * 4;
    m.indices.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
}

const RAIL_PROFILE: readonly (readonly [number, number])[] = [[-0.02, 0.4], [0.05, 0.47], [0, 0.55], [0.05, 0.63], [0, 0.71], [0.05, 0.78], [-0.02, 0.85]];

function guardrails(level: Level): MeshData {
  const m = emptyMesh();
  const step = 3;
  const s0 = 0, s1 = level.length + 70;
  const rows = Math.ceil((s1 - s0) / step) + 1;
  for (const sign of [-1, 1] as const) {
    const base = m.positions.length / 3;
    const positions: number[] = [];
    for (let r = 0; r < rows; r++) {
      const s = s0 + r * step;
      for (const [o, h] of RAIL_PROFILE) positions.push(...roadPoint(level, s, sign * (level.width + 0.5 + o), h));
    }
    const cols = RAIL_PROFILE.length;
    const normals = gridNormals(positions, rows, cols);
    for (let i = 0; i < positions.length; i++) { m.positions.push(positions[i]!); m.normals.push(normals[i]!); }
    for (let i = 0; i < positions.length / 3; i++) m.uvs.push(0, 0);
    for (const idx of gridIndices(rows, cols, (r) => !inGap(level, s0 + (r + 0.5) * step))) m.indices.push(base + idx);
    for (let s = s0; s <= s1; s += 4) {
      if (inGap(level, s)) continue;
      const p = roadPoint(level, s, sign * (level.width + 0.78), 0.4);
      appendBox(m, p, [0.06, 0.4, 0.06]);
    }
  }
  return m;
}

function towers(level: Level, seed: number, avoid: readonly (readonly [number, number])[] = []): MeshData {
  const m = emptyMesh();
  for (let s = 40; s < level.length + 60; s += 38) {
    for (const sign of [-1, 1] as const) {
      const r = hash2(Math.floor(s), sign, seed);
      const dist = 70 + hash2(Math.floor(s), sign + 5, seed) * 260;
      const width = 14 + r * 26, depth = 14 + hash2(Math.floor(s), sign + 9, seed) * 24;
      const height = 50 + Math.pow(hash2(Math.floor(s), sign + 13, seed), 2) * 230;
      const [x, , z] = roadPoint(level, s + r * 20, sign * (level.width + dist), 0);
      // GU47 wave 3 (g22): no box tower inside the footprint of a generated arcology
      if (avoid.some((a) => Math.hypot(a[0] - x, a[1] - z) < 80)) continue;
      appendBox(m, [x, -8 + height / 2, z], [width / 2, height / 2, depth / 2]);
    }
  }
  return m;
}

interface TownLot { readonly x: number; readonly y: number; readonly z: number; readonly w: number; readonly dep: number; readonly h: number; readonly s: number; readonly id: number; readonly sign: -1 | 1; /** Distance from the road edge (m). */ readonly d: number }
/** Lots of the cliff-top town (shared by the plaster-cube fallback and the generated villa/townhouse models). */
function townLots(level: Level, look: Look, seed: number): TownLot[] {
  const lots: TownLot[] = [];
  const act = level.acts.find((a) => /city/i.test(a.name));
  if (!act) return lots;
  const next = level.acts[level.acts.indexOf(act) + 1];
  const s0 = act.s, s1 = next ? next.s : act.s + 600;
  const sign = (look.seaSide * -1) as -1 | 1;
  let id = 1;
  for (let s = s0; s < s1; s += 17) {
    for (let k = 0; k < 3; k++) {
      const r1 = hash2(Math.floor(s) + k * 131, 3, seed), r2 = hash2(Math.floor(s) + k * 71, 5, seed), r3 = hash2(Math.floor(s) + k * 53, 9, seed);
      if (r1 < 0.28) continue;
      const d = 34 + k * 24 + r2 * 12;
      const w = 8 + r1 * 8, dep = 8 + r2 * 7, h = 6 + r3 * 11;
      const ss = s + r3 * 8;
      const [x, , z] = roadPoint(level, ss, sign * (level.width + d), 0);
      const y = flankY(level, look, sign, "hills", seed + 101, ss, d) - 1.5;
      lots.push({ x, y, z, w, dep, h, s: ss, id, sign, d });
      id++;
    }
  }
  return lots;
}

/** Cliff-top town: plaster cubes with flat roofs on the plateau above the road for the route's town act. uv.x carries the building id for the facade tint. */
function townBuildings(level: Level, look: Look, seed: number): MeshData {
  const m = emptyMesh();
  const act = level.acts.find((a) => /city/i.test(a.name));
  if (!act) return m;
  const next = level.acts[level.acts.indexOf(act) + 1];
  const s0 = act.s, s1 = next ? next.s : act.s + 600;
  const sign = (look.seaSide * -1) as -1 | 1;
  let id = 1;
  for (let s = s0; s < s1; s += 17) {
    for (let k = 0; k < 3; k++) {
      const r1 = hash2(Math.floor(s) + k * 131, 3, seed), r2 = hash2(Math.floor(s) + k * 71, 5, seed), r3 = hash2(Math.floor(s) + k * 53, 9, seed);
      if (r1 < 0.28) continue;
      const d = 34 + k * 24 + r2 * 12;
      const w = 8 + r1 * 8, dep = 8 + r2 * 7, h = 6 + r3 * 11;
      const [x, , z] = roadPoint(level, s + r3 * 8, sign * (level.width + d), 0);
      const y = flankY(level, look, sign, "hills", seed + 101, s + r3 * 8, d) - 1.5;
      const before = m.positions.length / 3;
      appendBox(m, [x, y + h / 2, z], [w / 2, h / 2, dep / 2]);
      for (let i = before; i < m.positions.length / 3; i++) m.uvs[i * 2] = m.uvs[i * 2]! + id;
      id++;
    }
  }
  return m;
}

/** Lateral offset of a street lamp pole from the road centre line. */
export const LAMP_POLE_OFFSET = 1.7;
/** True when a lamp pole at arc `s` on side `sign` would stand inside (or within 8 m of) a roofline shortcut deck. */
export function lampBlocksShortcut(level: Level, s: number, sign: 1 | -1): boolean {
  const l = sign * (level.width + LAMP_POLE_OFFSET);
  return level.shortcuts.some((sc) => s > sc.start - 8 && s < sc.end + 8 && Math.abs(l - sc.l) < 5.5 + 1.2);
}

/** True on a suction bank: a world-vertical pole there leans 20-45 deg off the tilted road and reads as a fallen mast
 * across the rolled chase frame (GPU QA, Nov 18), so the banks carry no street lamps. */
export function lampOnBank(level: Level, s: number): boolean {
  return Math.abs(roadProfile(level, s).bank) > 0.25;
}

/** Street lamps along both sides: poles with an arm toward the road (grey) and emissive heads (warm). */
function streetLamps(level: Level): { poles: MeshData; heads: MeshData } {
  const poles = emptyMesh(), heads = emptyMesh();
  let i = 0;
  for (let s = 90; s < level.length + 40; s += 64, i++) {
    if (inGap(level, s)) continue;
    const sign = i % 2 === 0 ? 1 : -1;
    // Pass-through QA (Nov 18): a pole at |l| = width + 1.7 stood inside the roofline shortcut deck (l = sc.l +- 5.5, 3-4.5 m up),
    // so the car drove through a 9 m lamp pole on the cut. No lamp on the shortcut's side along its deck (+- 8 m).
    if (lampBlocksShortcut(level, s, sign) || lampOnBank(level, s)) continue;
    const base = roadPoint(level, s, sign * (level.width + 1.7), 0);
    appendBox(poles, [base[0], base[1] + 4.6, base[2]], [0.11, 4.6, 0.11]);
    const arm = roadPoint(level, s, sign * (level.width + 1.7 - 1.1), 9.2);
    appendBox(poles, [arm[0], arm[1], arm[2]], [1.15, 0.07, 0.07]);
    const head = roadPoint(level, s, sign * (level.width + 1.7 - 2.2), 9.15);
    appendBox(heads, [head[0], head[1], head[2]], [0.5, 0.09, 0.2]);
  }
  return { poles, heads };
}

/** Open cone from `apex` along `dir` (unit), uv.x around, uv.y along the beam. */
function beamCone(apex: Vec3, dir: Vec3, length: number, endRadius: number, segments = 16): MeshData {
  const m = emptyMesh();
  const ref: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u: Vec3 = [dir[1] * ref[2] - dir[2] * ref[1], dir[2] * ref[0] - dir[0] * ref[2], dir[0] * ref[1] - dir[1] * ref[0]];
  const ul = Math.hypot(...u); u[0] /= ul; u[1] /= ul; u[2] /= ul;
  const v: Vec3 = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
  for (const t of [0, 1]) {
    const radius = 0.04 + endRadius * t;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const rx = u[0] * ca + v[0] * sa, ry = u[1] * ca + v[1] * sa, rz = u[2] * ca + v[2] * sa;
      m.positions.push(apex[0] + dir[0] * length * t + rx * radius, apex[1] + dir[1] * length * t + ry * radius, apex[2] + dir[2] * length * t + rz * radius);
      m.normals.push(rx, ry, rz);
      m.uvs.push(i / segments, t);
    }
  }
  const row = segments + 1;
  for (let i = 0; i < segments; i++) m.indices.push(i, i + row, i + 1, i + 1, i + row, i + row + 1);
  return m;
}

/* ------------------------------------------------------------------ vehicles */

const CAR_COLOURS = ["#d9dde6", "#1f2a3d", "#b3202a", "#e0b13a", "#2f6f4a", "#4a6b8a", "#f0f0f0", "#7d8896", "#c46a2b", "#3b3f48"];
/**
 * GU47 RH47-09: salt-faded traffic. Paint colours for the baked CC0 cars (no signal red: it is the objective accent), and
 * pale per-instance tints that multiply the generated models' base colour so a lineup reads as sun-bleached coastal
 * traffic in at least four hue families (sand, sea glass, slate, clay, sage).
 */
export const SALT_FADED_PAINT = ["#1c5d8c", "#1f7a72", "#d6a138", "#6c8b4e", "#b85d3b", "#4a5878", "#8c5a82", "#627d3c", "#2b445e", "#d8ceb8"];
export const SALT_FADED_TINTS = ["#f4efe4", "#dbe9e6", "#efe0c8", "#e0e4e8", "#f0dcd4", "#e3e6d2"];
const RIG_COLOURS: Record<string, string> = { box_truck: "#dce4ee", bus: "#e6a822", semi_tractor: "#243b58", tanker: "#c8d2de", semi: "#3b526e", car_carrier: "#5a6b80" };

const unionBox = (boxes: readonly LocalBox[]): LocalBox => {
  const min = [Infinity, 0, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) for (let c = 0; c < 3; c++) { if (c !== 1) min[c] = Math.min(min[c]!, b.min[c]!); max[c] = Math.max(max[c]!, b.max[c]!); }
  return { min, max };
};

/**
 * GU47 phase 6 (WP-32 triangle budget, PRD D7): repeated procedural props and traffic draw their full mesh only within
 * `LOD_NEAR_M` of the camera and a lightweight procedural `-far` LOD (`art/proceduralModels.ts`) beyond it. Only the near set
 * casts shadows: the single sun cascade covers 75 m, so a far caster never reached the map but cost a full depth draw.
 * At 150 m a 10 m tree is about 40 px tall on 720p; the LOD error stays under 2 px there. `?lod=0` and `?look=original`
 * keep one full-mesh draw per kind.
 */
export const LOD_NEAR_M = 360;
/** The camera moves this far before the scatter near/far split is rebuilt (rebuilding re-uploads the instance lists). */
export const LOD_STEP_M = 12;
interface ScatterItem { readonly p: Vec3; readonly yaw: number; readonly size: Vec3 }
interface LodScatter { readonly near: string; readonly far: string; readonly items: readonly ScatterItem[] }
const scatterTransform = (item: ScatterItem) => ({ position: item.p, rotation: [0, item.yaw, 0] as Vec3, scale: item.size });
const within = (a: ArrayLike<number>, b: ArrayLike<number>, r: number): boolean => (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2 < r * r;

/** The slice of a `batched.mesh` handle a vehicle slot writes through. */
interface SlotMesh { setMatrixAt(i: number, matrix: Float32Array): void; setVisibleAt(i: number, visible: boolean): void }

const carFor = (piece: string, index: number): CarKey | null => {
  if (piece === "sedan") return index % 2 === 0 ? "sedan" : "sportsCar";
  const key = CAR_FOR_PIECE[piece];
  return key ?? null;
};

/** Which sculpted 8-class procedural highway model stands in for a sim piece when rich models are active. */
const trafficClassFor = (piece: string, index: number, active: (key: string) => boolean): ProceduralTrafficKey | null => {
  const key = piece === "sedan" ? (index % 3 === 0 ? "hatch" : "sedan") : piece === "box_truck" ? "boxtruck" : piece;
  return (PROCEDURAL_TRAFFIC_KEYS as readonly string[]).includes(key) && active(key) ? (key as ProceduralTrafficKey) : null;
};

const CAB_COLOURS = ["#2f3e55", "#a32a2a", "#e0b13a", "#2b6a52", "#c46a2b"];
const GLASS_COLOUR = "#0a1119";
const DARK_COLOUR = "#1b1e24";

interface RigPart { readonly box: LocalBox; readonly colour: string }

/** Box rigs (bus, trucks, semis) detailed from their collision boxes: cab and cargo colours, chassis, windows, wheels, bumper and lamps. */
function rigParts(piece: string, boxes: readonly LocalBox[], cargoColour: string, cabColour: string): { parts: RigPart[]; tails: LocalBox[]; heads: LocalBox[] } {
  const parts: RigPart[] = [];
  const tails: LocalBox[] = [];
  const heads: LocalBox[] = [];
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): LocalBox => ({ min: [x0, y0, z0], max: [x1, y1, z1] });
  const zMin = Math.min(...boxes.map((b) => b.min[2]!)), zMax = Math.max(...boxes.map((b) => b.max[2]!));
  const cab = boxes.reduce((best, b) => (b.min[2]! < best.min[2]! ? b : best), boxes[0]!);
  const isBus = piece === "bus";
  boxes.forEach((b) => {
    const h = b.max[1]! - b.min[1]!;
    const chassis = b.min[1]! <= 0.4 && h <= 1.5;
    const colour = chassis ? DARK_COLOUR : b === cab && !isBus ? cabColour : cargoColour;
    parts.push({ box: b, colour });
  });
  const cabH = cab.max[1]! - cab.min[1]!;
  const cabW = cab.max[0]! - cab.min[0]!;
  if (isBus) {
    const body = cab;
    const len = body.max[2]! - body.min[2]!;
    for (const side of [-1, 1]) {
      const x = side > 0 ? body.max[0]! : body.min[0]!;
      parts.push({ box: box(Math.min(x, x + side * 0.04), body.min[1]! + cabH * 0.5, body.min[2]! + len * 0.06, Math.max(x, x + side * 0.04), body.min[1]! + cabH * 0.82, body.max[2]! - len * 0.06), colour: GLASS_COLOUR });
    }
    parts.push({ box: box(body.min[0]! + 0.1, body.min[1]! + cabH * 0.45, zMin - 0.03, body.max[0]! - 0.1, body.min[1]! + cabH * 0.85, zMin + 0.06), colour: GLASS_COLOUR });
    parts.push({ box: box(body.min[0]! + 0.12, body.min[1]! + cabH * 0.5, zMax - 0.06, body.max[0]! - 0.12, body.min[1]! + cabH * 0.82, zMax + 0.03), colour: GLASS_COLOUR });
  } else {
    parts.push({ box: box(cab.min[0]! + 0.12, cab.min[1]! + cabH * 0.5, cab.min[2]! - 0.03, cab.max[0]! - 0.12, cab.max[1]! - 0.1, cab.min[2]! + 0.08), colour: GLASS_COLOUR });
    for (const side of [-1, 1]) {
      const x = side > 0 ? cab.max[0]! : cab.min[0]!;
      parts.push({ box: box(Math.min(x, x + side * 0.04), cab.min[1]! + cabH * 0.52, cab.min[2]! + 0.25, Math.max(x, x + side * 0.04), cab.max[1]! - 0.12, cab.min[2]! + Math.min(1.5, (cab.max[2]! - cab.min[2]!) * 0.7)), colour: GLASS_COLOUR });
    }
  }
  const half = Math.max(...boxes.map((b) => b.max[0]!)) - 0.05;
  const axles = [zMin + (isBus ? 2.1 : 1.4), zMax - 1.3, zMax - 2.8];
  if (zMax - zMin > 14) axles.push(zMin + (cab.max[2]! - cab.min[2]!) + 1.4);
  for (const z of axles) for (const side of [-1, 1]) {
    parts.push({ box: box(side > 0 ? half - 0.26 : -half - 0.06, 0, z - 0.52, side > 0 ? half + 0.06 : -half + 0.26, 0.98, z + 0.52), colour: "#0e0f12" });
  }
  const rear = boxes.reduce((best, b) => (b.max[2]! > best.max[2]! ? b : best), boxes[0]!);
  parts.push({ box: box(rear.min[0]!, 0.42, rear.max[2]! - 0.04, rear.max[0]!, 0.74, rear.max[2]! + 0.14), colour: DARK_COLOUR });
  const rearW = (rear.max[0]! - rear.min[0]!) / 2;
  const rearLow = rear.min[1]! + (rear.max[1]! - rear.min[1]!) * 0.2;
  for (const sx of [-1, 1]) tails.push(box(sx * (rearW - 0.35) - 0.2, Math.max(0.55, rearLow) - 0.1, rear.max[2]! - 0.03, sx * (rearW - 0.35) + 0.2, Math.max(0.55, rearLow) + 0.1, rear.max[2]! + 0.08));
  const lampY = cab.min[1]! + cabH * 0.28;
  for (const sx of [-1, 1]) heads.push(box(sx * (cabW / 2 - 0.35) - 0.22, lampY - 0.1, cab.min[2]! - 0.06, sx * (cabW / 2 - 0.35) + 0.22, lampY + 0.1, cab.min[2]! + 0.04));
  return { parts, tails, heads };
}

interface VehicleDef { readonly piece: string; readonly variant: number; readonly car: CarKey | null; readonly trafficClass: ProceduralTrafficKey | null; readonly colour: string; readonly idol: string | null }

export interface WorldRuntime {
  /** The seated driver's bone map must be available before the first warm frame. */
  readonly driverReady: Promise<void>;
  /** `events` are the sim events of every step since the last frame (camera shake, FOV kicks, cut on recover). */
  update(run: Run, dt: number, time: number, aspect: number, events?: readonly SimEvent[]): void;
  reset(run: Run): void;
  /** Reduced motion: no camera shake and no FOV kicks. */
  setReducedMotion(on: boolean): void;
  batching(): Record<string, unknown> | null;
  /** Draw calls with every vehicle hidden vs shown: the delta is what the batched meshes cost. */
  probeBatchedDraws(): { hidden: number; visible: number; delta: number; instances: number; texturedInstances: number; batchedGeometries: number; geometries: number; features: readonly string[] };
  readonly vehicleInstances: number;
  /** GU47 RH47-13: presets registered for this route and the bursts fired (QA). */
  fx(): { readonly kinds: readonly SaltwindFxKind[]; readonly fired: number; readonly last: string | null };
  /** GU47 RH47-16 shots (no-ops on `?look=original`): the menu intro rail, any-input skip, the finish shot, the last frame. */
  startIntro(): void;
  skipIntro(): void;
  startFinish(): void;
  shot(): ShotFrame | null;
  /** Real-time visual hit-stop time scale (`1` normal, `< 1` during micro-freeze on close-pass/impact; never touches deterministic replay). */
  hitStopScale?(): number;
  /** Inputs of the ground-rush pass for the last frame (`art/groundRush.ts`); strength 0 while a shot owns the camera. */
  groundRush?(): GroundRushFrame;
}

/**
 * Prepare the opening chase, first jump and relay while the loading overlay
 * is opaque. The parked menu camera misses the driver, wheel blur, boost
 * beams, nearby traffic, particle pass and the relay's transient point light.
 * Use a separate countdown run so simulation, career and cue logs stay clean.
 */
export async function warmOpening(
  app: Pick<AuraApp, "step" | "stepAsync" | "precompile" | "effects">,
  runtime: Pick<WorldRuntime, "driverReady" | "update" | "reset" | "fx">,
  start: Run,
  aspect: number,
  signal: AbortSignal
): Promise<void> {
  await runtime.driverReady;
  if (signal.aborted) return;
  const { level } = start;
  const launch = level.lineups[0]?.kicker.s ?? level.ramps[0]?.[0];
  const gate = level.gates[0];
  const effects = runtime.fx().kinds.length ? app.effects : undefined;
  const frame = (pose: Run, time: number): void => {
    runtime.update(pose, 0, time, aspect);
    app.step(1 / 60);
  };
  try {
    frame(start, 0);
    const racing: Run = { ...start, phase: "running", countdown: 0, v: 60 };
    // The first detailed truck cab uses transmissive glass. The far model
    // has no glass, and the opening jump only sees the distant traffic.
    // Submit the close view both before and during the checkpoint flash.
    const truck = start.traffic.find(car => car.piece === "box_truck" || car.piece === "tanker");
    const approach = truck ? { ...racing, s: Math.max(0, truck.s - 24) } : undefined;
    if (approach) {
      runtime.update(approach, 0, 0, aspect);
      await app.stepAsync(0);
      if (signal.aborted) return;
    }
    if (launch !== undefined) {
      effects?.burst("saltwind-launch", roadPoint(level, launch, 0, 1), { camera: false });
      frame({ ...racing, s: launch, boosting: true }, 0.25);
      frame({ ...racing, s: launch + 30, h: 4, grounded: false, boosting: true }, 0.5);
    }
    if (gate) {
      const at = roadPoint(level, gate.s, gate.l, 1);
      effects?.burst("saltwind-gate", at, { camera: false });
      effects?.burst("saltwind-land", at, { camera: false });
      runtime.update({ ...racing, s: gate.s, nextGate: 1 }, 0, 0.75, aspect);
      // Wait for the sprite requests from the actual submitted gate frame
      // before precompile settles the atlas and the next draw binds it.
      await app.stepAsync(1 / 60);
      if (signal.aborted) return;
      await app.precompile?.(undefined, { signal });
      if (signal.aborted) return;
      frame({ ...racing, s: gate.s + 30, nextGate: 1 }, 1);
      if (approach) {
        runtime.update({ ...approach, nextGate: 1 }, 0, 1.25, aspect);
        await app.stepAsync(0);
      }
    }
  } finally {
    if (!signal.aborted) {
      effects?.clear();
      runtime.reset(start);
      runtime.update(start, 0, 0, aspect);
      // Particles are cleared immediately. The checkpoint light fades over
      // 300 ms, so let it finish before the player sees the countdown.
      if (effects && gate) for (let i = 0; i < 4; i++) app.step(0.1);
    }
  }
}

export interface World {
  readonly scene: Scene;
  readonly level: Level;
  readonly look: Look;
  /** Traffic and lineup vehicles. */
  readonly vehicleCount: number;
  /** Batched instances across every vehicle mesh (one per vehicle per material group, boxes for rigs). */
  readonly vehicleSlots: number;
  /** Pooled geometries across the batched vehicle meshes. */
  readonly vehicleGeometries: number;
  readonly vehicleMeshes: number;
  /** Nodes whose texture the engine uploads after mount (generated models): the page waits for them before it hides the loading screen. */
  readonly texturedNodes: number;
  /**
   * Idol set-piece grounding audit (GPU QA F2): each Idol landmark's base height against the terrain under its footprint
   * (centre + 4 corners, road frame). `baseY` <= `groundMin` (no floating corner) and only a small skirt below it.
   */
  readonly idolGrounding: readonly IdolGrounding[];
  bind(app: AuraApp): WorldRuntime;
}

export interface IdolGrounding {
  readonly name: string;
  readonly baseY: number;
  readonly groundMin: number;
  readonly groundMax: number;
}

/** Depth an Idol set piece's base sits below the lowest terrain point under its footprint (hides the seam on slopes). */
export const IDOL_GROUND_SKIRT = 0.25;
/** Lighthouse headland rock: scale (x, z widened under an Idol lighthouse so its keeper's cottage sits on the flat top) and top. */
export const LIGHTHOUSE_ROCK_SCALE_IDOL = 54;
export const LIGHTHOUSE_ROCK_TOP = -3 + 14;

/** Writes the instance matrix into `out` (one scratch buffer per world: `setMatrixAt` copies, so nothing is allocated per frame). */
export function matrixFor(psi: number, centre: Vec3, size: Vec3, out: Float32Array = new Float32Array(16)): Float32Array {
  const c = Math.cos(psi), s = Math.sin(psi);
  out[0] = c * size[0]; out[1] = 0; out[2] = -s * size[0]; out[3] = 0;
  out[4] = 0; out[5] = size[1]; out[6] = 0; out[7] = 0;
  out[8] = s * size[2]; out[9] = 0; out[10] = c * size[2]; out[11] = 0;
  out[12] = centre[0]; out[13] = centre[1]; out[14] = centre[2]; out[15] = 1;
  return out;
}

/** RH47-15: one rotor blade (22 m) turning about the world x axis at the hub, as an instance matrix written into `out`. */
export function bladeMatrix(hub: readonly number[], angle: number, out: Float32Array = new Float32Array(16)): Float32Array {
  const c = Math.cos(angle), s = Math.sin(angle);
  const w = 0.5, len = 22, t = 1.4;
  // columns: x (blade thickness), y (blade length along (0, c, s)), z (chord along (0, -s, c))
  out[0] = w; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = c * len; out[6] = s * len; out[7] = 0;
  out[8] = 0; out[9] = -s * t; out[10] = c * t; out[11] = 0;
  out[12] = hub[0]!; out[13] = hub[1]! + c * len / 2; out[14] = hub[2]! + s * len / 2; out[15] = 1;
  return out;
}

export const fogFor = (look: Look): FogLook => ({ fogColor: look.horizon, fogNear: look.fogNear, fogFar: look.fogFar });

const PLAYER_SCALE = 1.12;
const DUST_COLOUR: Record<string, readonly [number, number, number]> = { coast: [0.8, 0.78, 0.74], canyon: [0.62, 0.38, 0.28], skyway: [0.22, 0.28, 0.42] };

/**
 * GU47 (RH47-04): the route IBLs from the E-A catalogue (`/hdri/<id>_1k.hdr`). They light and reflect the engine-lit
 * vehicles and props only; the custom dome stays the visible sky (background off).
 */
export const ROUTE_HDRI = defineAuraAssets({
  saltwindHdriSunbreak: { type: "texture", format: "hdr", url: lookHdriUrl(SALTWIND_LOOK.sunbreak.hdri) },
  saltwindHdriRedline: { type: "texture", format: "hdr", url: lookHdriUrl(SALTWIND_LOOK.redline.hdri) },
  saltwindHdriHalo: { type: "texture", format: "hdr", url: lookHdriUrl(SALTWIND_LOOK.halo.hdri) }
});
const HDRI_FOR_ROUTE = { sunbreak: ROUTE_HDRI.saltwindHdriSunbreak, redline: ROUTE_HDRI.saltwindHdriRedline, halo: ROUTE_HDRI.saltwindHdriHalo } as const;

/** RH47-14: the per-route display LUTs (`art/lut.ts` writes them), served from the example's assets. */
export const ROUTE_LUT_URL = {
  sunbreak: new URL("./assets/luts/saltwind-sunbreak.cube", import.meta.url).pathname,
  redline: new URL("./assets/luts/saltwind-redline.cube", import.meta.url).pathname,
  halo: new URL("./assets/luts/saltwind-halo.cube", import.meta.url).pathname
} as const;

/** Name of the route IBL node: the route and the catalogue file, so `diagnostics().lighting.environment.source` names both. */
export const routeIblName = (row: SaltwindLookRow): string => `route IBL ${row.id} ${row.hdri}_1k`;

/** Shadow of the GU47 key (RH47-03 + 5.7.2): one soft PCSS cascade with a roadster-ahead fixed shadow fit box from `art/look.ts`. */
export const keyShadowFor = (row: SaltwindLookRow, center: readonly [number, number, number] = row.shadow.fit.center) => ({
  cascades: row.shadow.cascades,
  maxDistance: row.shadow.maxDistance,
  filter: row.shadow.filter,
  mapSize: row.shadow.mapSize,
  softness: row.shadow.softness,
  fit: {
    center: [center[0], center[1], center[2]] as [number, number, number],
    extent: [row.shadow.fit.extent[0], row.shadow.fit.extent[1]] as [number, number],
    depth: row.shadow.fit.depth
  }
});

/** The relay gate glow per route (RH47-11: route-tinted gantries replace today's cyan emissive boxes). */
export const gantryColours = (look: Look): { frame: Vec3; glow: Vec3; glowAmount: number } => {
  if (!look.row) return { frame: hexLinear(0x2ad6ff) as Vec3, glow: hexLinear(0x2ad6ff) as Vec3, glowAmount: 1.8 };
  const g = look.row.gantry;
  return { frame: hexLinear(parseInt(g.frame.slice(1), 16)) as Vec3, glow: hexLinear(parseInt(g.glow.slice(1), 16)) as Vec3, glowAmount: g.glowAmount };
};

export function buildWorld(
  levelIndex: number,
  mode: "gu47" | "original" = typeof location !== "undefined" ? lookModeFrom(location.search) : "gu47",
  options: { readonly richScenery?: boolean; readonly idol?: boolean } = {}
): World {
  const level = LEVELS[levelIndex]!;
  const look = lookFor(level.id, mode);
  const row = look.row;
  const seed = level.seed;
  const sunDirection = look.sunDir;
  const query = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
  const enabled = (flag: string): boolean => query.get(flag) !== "0";
  const builder: Scene = scene()
    .background(row ? row.fog.color : hexString(level.fog))
    .camera(camera.perspective({ position: roadPoint(level, 0, 0, 6), target: roadPoint(level, 40, 0, 2), fov: 60, near: 0.4, far: 7000, ...labCameraDepth(row !== null) }));
  if (row) {
    // RH47-02/03: the look row's one shadowed key (the same sun the GLSL surfaces read) and its one unshadowed fill.
    const fillDir = directionFromAngles(row.fill.elevationDeg, row.fill.azimuthDeg);
    const shadowAhead = roadPoint(level, 24, 0, 0);
    builder.add(lights.directional({ name: "sun", position: [sunDirection[0] * 500, sunDirection[1] * 500, sunDirection[2] * 500], target: [0, 0, 0], intensity: row.sun.intensity, color: row.sun.color, shadow: enabled("shadow") ? keyShadowFor(row, shadowAhead) : false }));
    if (row.fill.kind === "city-glow") {
      builder.add(lights.hemisphere({ name: "city glow", skyColor: row.ambient.sky, groundColor: row.fill.color, intensity: row.fill.intensity }));
    } else {
      builder.add(lights.directional({ name: row.fill.kind === "sea-bounce" ? "sea bounce" : "violet rim", position: [fillDir[0] * 300, fillDir[1] * 300, fillDir[2] * 300], target: [0, 0, 0], intensity: row.fill.intensity, color: row.fill.color, shadow: false }));
    }
  } else {
    builder
      .add(lights.directional({ name: "sun", position: [sunDirection[0] * 500, sunDirection[1] * 500, sunDirection[2] * 500], target: [0, 0, 0], intensity: look.keyLight.intensity, color: look.keyLight.color, shadow: enabled("shadow") ? { cascades: 1, maxDistance: 90 } : false }))
      .add(lights.directional({ name: "fill", position: [-sunDirection[0] * 300, 120, -sunDirection[2] * 300], target: [0, 0, 0], intensity: look.fillLight.intensity, color: look.fillLight.color, shadow: false }));
  }
  if (enabled("env")) {
    if (row) builder.add(environments.hdri({ name: routeIblName(row), texture: HDRI_FOR_ROUTE[row.id], intensity: row.environmentIntensity, rotation: (row.environmentRotationDeg * Math.PI) / 180, background: false }));
    else builder.add(environments.preset(look.night ? "night" : look.id === "redline" ? "sunset" : "studio", { name: "route IBL", intensity: look.envIntensity, background: false }));
  }
  if (enabled("fog")) {
    const fogNear = Math.max(look.fogNear, 360);
    const fogFar = Math.max(look.fogFar, 2800);
    builder.add(effects.fog({ name: "haze", mode: "linear", near: fogNear, far: fogFar, maxOpacity: 0.08, affectsBackground: false, color: look.engineFog }));
  }
  if (enabled("post")) {
    if (row) {
      // 6.0 uplift: full-strength contact shadows (tyres sit in their shadow), AO that reads under the car, in the arches,
      // along the barriers and in the rock seams, and a camera motion blur at speed (off under reduced motion, High+ only).
      if (enabled("shadow")) builder.add(effects.contactShadows({ length: 0.6, thickness: 0.08, steps: 16, intensity: row.id === "halo" ? 0.8 : 1 }));
      builder
        // 6.0 pass 2: AO 1.05 -> 2.2 (an exponent on visibility above 1 since 6.0; pass 1 was clamped to 1). SSR stays at
        // 0.58. The road, terrain and sea write per-pixel SSR guides through a3d_ssr (WebGL2), so the asphalt reflects by
        // its own roughness; roughness 0.22 is now only the WebGPU / no-guide fallback.
        .add(effects.ambientOcclusion({ name: "ssao", intensity: 2.2, radius: 0.9 }))
        .add(effects.screenSpaceReflections({ name: "ssr", intensity: row.id === "halo" ? 0.72 : 0.58, maxDistance: 36, roughness: 0.22, thickness: 0.28 }))
        .add(effects.godRays({ name: "sun-shafts", source: "sun", intensity: 0.008, density: 0.25, decay: 0.95, samples: 48, color: row.sun.color }))
        .add(effects.cinematicBloom({ name: "bloom", intensity: look.bloom.intensity, threshold: look.bloom.threshold, radius: look.bloom.radius }));
      // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.
    } else {
      builder.add(effects.bloom({ name: "bloom", intensity: look.bloom.intensity, threshold: look.bloom.threshold, scatter: look.bloom.radius }));
    }
    builder
      .add(effects.colorGrade({ name: "grade", exposure: look.grade.exposure, contrast: look.grade.contrast, saturation: look.grade.saturation, ...(row ? { vibrance: row.grade.vibrance, temperature: row.grade.temperature, tint: row.grade.tint, ...(enabled("lut") ? { lut: ROUTE_LUT_URL[row.id], lutIntensity: SALTWIND_LUT_INTENSITY } : {}) } : {}) }))
      .add(effects.vignette({ name: "vignette", intensity: look.vignette, smoothness: 0.7 }))
      .add(effects.antiAlias({ name: "fxaa", mode: "fxaa" }));
    if (row && row.post.grain > 0) builder.add(effects.filmGrain({ name: "grain", intensity: row.post.grain }));
  }

  const width = level.width;
  const laterals = [-width, -width * 0.75, -width * 0.5, -width * 0.25, 0, width * 0.25, width * 0.5, width * 0.75, width];
  const glow = hexLinear(0x2ad6ff);

  /* ---- sky dome (follows the camera) ---- */
  builder.add(primitives.sphere({ name: "sky", position: [0, 0, 0], size: 6000, params: { widthSegments: 32, heightSegments: 16 }, material: material.custom(skySpec(look)) }).runtime({ id: "sky" }));

  /* ---- road, kickers, roofline shortcuts ---- */
  const road = strip(level, 0, level.length + 80, 3, laterals, () => 0, (mid) => !inGap(level, mid), width);
  builder.add(geometry.custom(dyn(road), { name: "road", material: material.custom(roadSpec(look, [0.96, 0.97, 0.99], look.row ? [0.95, 0.96, 0.98] : glow)) }).runtime({ id: "road" }));
  level.lineups.forEach((lineup, i) => {
    const k = lineup.kicker;
    const wedge = strip(level, k.s, k.s + k.len, 1.5, [-k.w, -k.w / 2, 0, k.w / 2, k.w], (s) => {
      const t = (s - k.s) / k.len;
      return k.h * t * t;
    }, () => true, k.w);
    builder.add(geometry.custom(dyn(wedge), { name: `kicker-${i}`, material: material.custom(rampSpec(look, glow)), castShadow: false }));
  });
  level.shortcuts.forEach((sc, i) => {
    const deck = strip(level, sc.start, sc.end, 4, [sc.l - 5.5, sc.l, sc.l + 5.5], () => sc.height, () => true, 5.5);
    builder.add(geometry.custom(dyn(deck), { name: `shortcut-${i}`, material: material.custom(rampSpec(look, glow)), castShadow: false }));
  });

  /* ---- terrain, guardrails, towers ---- */
  const seaKind = look.style === "canyon" ? "cliff" : "sea";
  builder.add(geometry.custom(dyn(flank(level, look, look.seaSide, seaKind, seed)), { name: "flank-sea", material: material.custom(terrainSpec(look)) }).runtime({ id: "flank-sea" }));
  if (look.style !== "skyway") builder.add(geometry.custom(dyn(flank(level, look, (look.seaSide * -1) as -1 | 1, look.style === "coast" ? "hills" : "cliff", seed + 101)), { name: "flank-cliff", material: material.custom(terrainSpec(look)) }));
  else builder.add(geometry.custom(dyn(flank(level, look, (look.seaSide * -1) as -1 | 1, "sea", seed + 101)), { name: "flank-far", material: material.custom(terrainSpec(look)) }));
  builder.add(geometry.custom(dyn(guardrails(level)), { name: "guardrails", material: material.custom(solidSpec(look, [0.72, 0.74, 0.77], [0, 0, 0], 0, 0.32, 0.9, look.row ? 1 : 0)), castShadow: false }));
  const richSceneryOn = options.richScenery ?? (row !== null);
  const richModelReady = (_key: string): boolean => richSceneryOn;
  // Idol wow pass (art/idol.ts): generated GLBs on the GU47 looks; `?idol=0` or a missing key keeps the procedural model.
  const idolOn = row !== null && richSceneryOn && (options.idol ?? idolEnabled(query));
  const idol = (key: string): IdolModelRef | null => (idolOn ? idolAsset(key) : null);
  let idolModelNodes = 0;
  const idolGrounding: IdolGrounding[] = [];
  const seaKindAll = look.style === "canyon" ? "cliff" : "sea";
  /**
   * Terrain under a footprint centred at road position (s, l), `halfAlong` metres along the road and `halfAcross` across it:
   * the flank height (same side/kind/seed rule as the landmark placements) at the centre and the four corners.
   */
  const groundUnder = (s: number, l: number, halfAlong: number, halfAcross: number, kindOverride?: "sea" | "cliff" | "hills"): { min: number; max: number } => {
    const side = (Math.sign(l) || 1) as -1 | 1;
    const kind = kindOverride ?? (side === look.seaSide ? seaKindAll : look.style === "coast" ? "hills" : "cliff");
    const sd = side === look.seaSide ? seed : seed + 101;
    const d0 = Math.abs(l) - level.width;
    let min = Infinity, max = -Infinity;
    for (const [ds, dd] of [[0, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
      const y = flankY(level, look, side, kind, sd, s + ds * halfAlong, Math.max(0, d0 + dd * halfAcross));
      min = Math.min(min, y); max = Math.max(max, y);
    }
    return { min, max };
  };
  const palette = createSaltwindMaterialPalette();
  const scenery = getProceduralSceneryLibrary();

  // GU47 wave 3 (g22, RH47-11): sculpted arcology spires on Halo; the stand-in box skyline leaves their footprints clear
  const arcologyOn = look.style === "skyway" && row !== null && enabled("landmarks") && richModelReady("arcology");
  const arcologySpots = arcologyOn ? landmarkPlacements("arcology", level.length, width, look.seaSide, seed) : [];
  const arcologyXZ = arcologySpots.map((p): readonly [number, number] => { const [x, , z] = roadPoint(level, p.s, p.l, 0); return [x, z]; });
  if (look.style === "skyway") builder.add(geometry.custom(dyn(towers(level, seed, arcologyXZ)), { name: "towers", material: material.custom(towerSpec(look)), castShadow: false }));
  if (look.style !== "canyon") {
    const lamps = streetLamps(level);
    builder.add(geometry.custom(dyn(lamps.poles), { name: "lamp-poles", material: material.custom(solidSpec(look, [0.36, 0.38, 0.42], [0, 0, 0], 0, 0.5, 0.6)), castShadow: false }));
    builder.add(geometry.custom(dyn(lamps.heads), { name: "lamp-heads", material: material.custom(solidSpec(look, [1, 0.93, 0.8], [1, 0.9, 0.7], look.night ? 5 : 2.4, 0.3)), castShadow: false }));
  }
  // Legacy plaster-box town and stacked-cylinder lighthouse stand-ins only when `richModelReady` is off (Node unit-test baseline).
  const richTown = richModelReady("villa") || richModelReady("townhouse");
  if (look.style === "coast" && !richTown) {
    const town = townBuildings(level, look, seed);
    if (town.indices.length) builder.add(geometry.custom(dyn(town), { name: "town", material: material.custom(townSpec(look)) }));
  }
  if (look.style === "coast") {
    const lightS = Math.min(level.length - 260, 2520);
    const base = roadPoint(level, lightS, look.seaSide * (level.width + 95), 0);
    // the Idol lighthouse (tower + keeper's cottage) needs a wider flat rock top than the procedural tower
    const lighthouseIdolRock = richModelReady("lighthouse") && idol(IDOL_LIGHTHOUSE) !== null;
    const white = (): ReturnType<typeof material.custom> => material.custom(solidSpec(look, [0.82, 0.8, 0.76], [0, 0, 0], 0, 0.6));
    const red = (): ReturnType<typeof material.custom> => material.custom(solidSpec(look, [0.62, 0.08, 0.06], [0, 0, 0], 0, 0.55));
    // Stratified headland rock island under the lighthouse (`strataSpec` carries both GLSL and WGSL twins).
    builder.add(geometry.custom(dynProc(scenery.seaStack), {
      name: "lighthouse-rock",
      position: [base[0], -3, base[2]],
      scale: lighthouseIdolRock ? [LIGHTHOUSE_ROCK_SCALE_IDOL, 14, LIGHTHOUSE_ROCK_SCALE_IDOL] : [36, 14, 36],
      material: material.custom(row ? strataSpec(look) : terrainSpec(look))
    }));
    const proceduralTower = !richModelReady("lighthouse");
    const tier = (name: string, y: number, dia: number, h: number, mat: ReturnType<typeof material.custom>): void => {
      if (proceduralTower) builder.add(primitives.cylinder({ name: `lighthouse-${name}`, position: [base[0], y + h / 2, base[2]], size: [dia, h, dia], material: mat }));
    };
    tier("base", 6, 10.5, 22, white());
    tier("band-a", 28, 9.2, 6, red());
    tier("shaft", 34, 8.2, 20, white());
    tier("band-b", 54, 7.6, 5, red());
    tier("gallery", 59, 9, 1.4, white());
    tier("lantern", 60.4, 5.6, 6, material.custom(solidSpec(look, [1, 0.85, 0.5], [1, 0.72, 0.28], 3.2, 0.2)));
    tier("cap", 66.4, 6.6, 2.4, red());
  }

  /* ---- Hero Roadster goes in before scenery & traffic (`hero-first.test.ts`):
   *      WP-26 sculpted symmetrical open-top Pininfarina-inspired GT roadster (`clearcoatPaint` crimson + `lacquer` stripes &
   *      mahogany steering wheel + `fabric` quilted saddle-tan leather seats + `physical` raked windscreen + `brushedMetal`
   *      chrome + 4 independent 3-part Borrani wire-spoke wheels with brake rotors) on GU47. ---- */
  const heroSculpted = row !== null;
  const legacyRichPlayer = !heroSculpted && richModelReady("roadster");
  const playerIds: string[] = [];
  const wheelSpecs: { readonly id: string; readonly rimId: string; readonly rotorId: string; readonly blurId: string; readonly offset: Vec3; readonly front: boolean }[] = [];
  const heroIdol = heroSculpted ? idol(IDOL_HERO_BODY) : null;
  const heroWheelScale = heroIdol ? IDOL_HERO_WHEEL_SCALE : 1;
  /** Rigged Idol driver under the Idol body (GLB url for the skeleton, node scale), or null. */
  let heroDriver: { readonly url: string; readonly scale: number } | null = null;
  if (heroSculpted) {
    const rig = getRoadsterRigGeometries();
    const addChassisPart = (id: string, mesh: RoadsterMesh, mat: AuraMaterialSpec, castShadow: boolean): void => {
      builder.add(geometry.custom(dynRig(mesh), { name: id, castShadow, material: mat }).runtime({ id }));
      playerIds.push(id);
    };
    if (heroIdol) {
      // 5.7.1 automotive lacquer clearcoat + chrome roll-hoops (aligned to swRoadsterBodyB arches behind the seats) + 6.3.0 optical prism ruby tail-lenses.
      const roadsterLacquerOverrides = [{ clearcoat: 1.0, clearcoatRoughness: 0.025, envMapIntensity: 2.0 }] as const;
      const rollHoopMat = material.studioMetal({ color: "#eef4fa", metallic: 0.96, roughness: 0.12, envMapIntensity: 1.35 });
      const tailPrismMat = surfaces.prismLens({
        color: "#e61a24",
        emissiveIntensity: look.night ? 3.2 : 2.1,
        facetScale: 32,
        housingDepth: 0.08
      });
      builder.add(group("car-body", [
        model(heroIdol, { scaleMode: "world", name: "car-body-idol", position: [0, IDOL_HERO_BODY_Y, IDOL_HERO_BODY_Z], rotation: [0, Math.PI, 0], scale: IDOL_HERO_BODY_SCALE, castShadow: true, receiveShadow: true, materialOverrides: roadsterLacquerOverrides }),
        primitives.torus({ name: "car-rollhoop-l", position: [-0.325, 0.72, 1.36], size: [0.38, 0.38, 0.05], material: rollHoopMat, castShadow: false }),
        primitives.torus({ name: "car-rollhoop-r", position: [0.325, 0.72, 1.36], size: [0.38, 0.38, 0.05], material: rollHoopMat, castShadow: false }),
        primitives.sphere({ name: "car-tail-l", position: [-0.62, 0.11, 2.15], scale: [1.3, 0.72, 0.4], size: 0.15, material: tailPrismMat, castShadow: false }),
        primitives.sphere({ name: "car-tail-r", position: [0.62, 0.11, 2.15], scale: [1.3, 0.72, 0.4], size: 0.15, material: tailPrismMat, castShadow: false })
      ]).runtime({ id: "car-body" }));
      playerIds.push("car-body");
      idolModelNodes++;
      // GPU QA F2: the Idol body has no driver; a rigged Idol racer sits in the left seat, hands on a turning steering wheel
      const driverRef = idol(IDOL_DRIVER);
      if (driverRef) {
        heroDriver = { url: driverRef.url, scale: DRIVER_HEIGHT / (idolBounds(driverRef)[1] || 1) };
        builder.add(model(driverRef, { scaleMode: "world", name: "car-driver-idol", castShadow: true, receiveShadow: true }).runtime({ id: "car-driver-idol" }));
        builder.add(primitives.torus({ name: "car-steering-rim", size: [STEERING_WHEEL_RADIUS * 2, STEERING_WHEEL_RADIUS * 2, 0.03], material: palette.mahoganyWood, castShadow: false }).runtime({ id: "car-steering-rim" }));
        builder.add(primitives.box({ name: "car-steering-spoke", size: [STEERING_WHEEL_RADIUS * 1.9, 0.035, 0.02], material: palette.anisotropicChrome, castShadow: false }).runtime({ id: "car-steering-spoke" }));
        idolModelNodes++;
      }
    } else {
      addChassisPart("car-body", rig.body, palette.roadsterTeal, true);
      addChassisPart("car-stripes", rig.stripes, palette.ivoryLacquer, false);
      addChassisPart("car-chrome", rig.chrome, palette.anisotropicChrome, false);
      addChassisPart("car-seats", rig.seats, palette.tanQuiltedLeather, false);
      addChassisPart("car-wood", rig.wood, palette.mahoganyWood, false);
      addChassisPart("car-cockpit", rig.cockpit, palette.charcoalCabinFabric, false);
      addChassisPart("car-driver-skin", rig.driverSkin, palette.driverSkin, false);
      addChassisPart("car-driver-hair", rig.driverHair, palette.driverHair, false);
      addChassisPart("car-glass", rig.glass, palette.windshieldGlass, false);
      addChassisPart("car-headlamps", rig.headlamps, palette.headlampGlow, false);
      addChassisPart("car-taillamps", rig.taillamps, surfaces.prismLens({
        color: "#e61a24",
        emissiveIntensity: look.night ? 3.2 : 2.1,
        facetScale: 32,
        housingDepth: 0.08
      }), false);
    }
    const wheelY = ROADSTER_WHEEL_RADIUS * heroWheelScale - ROADSTER_HALF_H;
    const wheelCorners = [
      { tag: "fl", sx: -1, z: ROADSTER_FRONT_Z, front: true },
      { tag: "fr", sx: 1, z: ROADSTER_FRONT_Z, front: true },
      { tag: "rl", sx: -1, z: ROADSTER_REAR_Z, front: false },
      { tag: "rr", sx: 1, z: ROADSTER_REAR_Z, front: false }
    ] as const;
    // Rolling-wheels pass: under the Idol body the tyres get bold tread lugs (a smooth torus hides its rotation) and a wider
    // track so the tread stands flush with the body's flared fenders, visible from the chase camera (art/wheels.ts)
    const sharedTireGeo = heroIdol ? dynRig(buildTreadTyreMesh(ROADSTER_WHEEL_RADIUS, ROADSTER_WHEEL_WIDTH)) : dynRig(rig.wheelTire);
    const heroTrackX = heroIdol ? HERO_IDOL_TRACK_X : ROADSTER_TRACK_X;
    const blurGeo = (sx: number) => dynRig(buildBlurDiscMesh(ROADSTER_WHEEL_RADIUS * 0.66, 28, sx * ROADSTER_WHEEL_WIDTH * 0.56));
    const sharedRimLeftGeo = dynRig(rig.wheelRimLeft);
    const sharedRimRightGeo = dynRig(rig.wheelRimRight);
    const sharedRotorGeo = dynRig(rig.wheelRotor);
    for (const w of wheelCorners) {
      const id = `car-wheel-${w.tag}`;
      const rimId = `car-rim-${w.tag}`;
      const rotorId = `car-rotor-${w.tag}`;
      builder.add(geometry.custom(sharedTireGeo, { name: id, castShadow: true, material: palette.tireRubber }).runtime({ id }));
      builder.add(geometry.custom(w.sx < 0 ? sharedRimLeftGeo : sharedRimRightGeo, { name: rimId, castShadow: false, material: palette.anisotropicChrome }).runtime({ id: rimId }));
      builder.add(geometry.custom(sharedRotorGeo, { name: rotorId, castShadow: false, material: palette.machinedAlloy }).runtime({ id: rotorId }));
      const blurId = `car-blur-${w.tag}`;
      builder.add(geometry.custom(blurGeo(w.sx), { name: blurId, castShadow: false, receiveShadow: false, material: HERO_BLUR_MATERIALS[0]! }).runtime({ id: blurId }));
      wheelSpecs.push({ id, rimId, rotorId, blurId, offset: [w.sx * heroTrackX, wheelY, w.z], front: w.front });
    }
  } else if (legacyRichPlayer) {
    const sportBody = carGroup("sportsCar", "paint")!;
    builder.add(geometry.custom(
      geometry.dynamic({ positions: sportBody.positions, normals: sportBody.normals, uvs: new Float32Array((sportBody.positions.length / 3) * 2), indices: sportBody.indices }),
      { name: "car-body", castShadow: true, material: palette.roadsterTeal }
    ).runtime({ id: "car-body" }));
    playerIds.push("car-body");
  }

  /* ---- WP-26 sculpted multi-material coastal scenery: headland lighthouse, cliffside villas & townhouses, palms, pines, boulders ---- */
  const lodOn = row !== null && enabled("lod");
  const farLodReady = (_key: string): boolean => lodOn && richSceneryOn;
  const lodScatter: LodScatter[] = [];
  const lodFarNodes: Parameters<typeof builder.add>[0][] = [];
  let hasBeaconBeam = false;

  const scatterProcedural = (
    name: string,
    nearGeo: ProceduralGroupGeometry,
    nearMat: AuraMaterialSpec,
    items: readonly ScatterItem[],
    options: { farGeo?: ProceduralGroupGeometry; farMat?: AuraMaterialSpec; farKey?: string; castShadow?: boolean; wind?: boolean } = {}
  ): void => {
    if (!items.length) return;
    const wind = row && options.wind
      ? { wind: { strength: row.id === "halo" ? 0.3 : 0.6, directionDeg: (Math.atan2(row.wind[0], row.wind[1]) * 180) / Math.PI, assetHeight: 1 } }
      : {};
    builder.add(instances.custom(dynProc(nearGeo) as never, {
      name,
      material: nearMat,
      transforms: items.map(scatterTransform),
      ...(options.castShadow === false ? { castShadow: false } : {}),
      ...wind
    } as never).runtime({ id: name }));
    if (!options.farGeo || !options.farKey || !farLodReady(options.farKey) || items.length <= 1) return;
    lodFarNodes.push(instances.custom(dynProc(options.farGeo) as never, {
      name: `${name}-far`,
      material: options.farMat ?? nearMat,
      transforms: items.map(scatterTransform),
      castShadow: false,
      ...wind
    } as never).runtime({ id: `${name}-far` }));
    lodScatter.push({ near: name, far: `${name}-far`, items });
  };

  if (look.style === "coast" && richModelReady("lighthouse")) {
    const lightS = Math.min(level.length - 260, 2520);
    const lb = roadPoint(level, lightS, look.seaSide * (level.width + 95), 0);
    const towerH = 72;
    const lighthouseIdol = idol(IDOL_LIGHTHOUSE);
    let lanternY = 6 + towerH * 0.89;
    if (lighthouseIdol) {
      // Idol lighthouse (tower, gallery, lantern, dome and keeper's cottage in one GLB), its front (+Z) turned to the road
      const toRoad = roadPoint(level, lightS, 0, 0);
      // grounded on the flat top of the (widened) headland rock, a skirt below it (was y 6: 5 m of tower and cottage buried)
      const lighthouseY = LIGHTHOUSE_ROCK_TOP - IDOL_GROUND_SKIRT;
      builder.add(model(lighthouseIdol, { scaleMode: "world", name: "lighthouse-model", position: [lb[0], lighthouseY, lb[2]], rotation: [0, Math.atan2(toRoad[0] - lb[0], toRoad[2] - lb[2]), 0], castShadow: false, receiveShadow: true }));
      idolGrounding.push({ name: "lighthouse-model", baseY: lighthouseY, groundMin: LIGHTHOUSE_ROCK_TOP, groundMax: LIGHTHOUSE_ROCK_TOP });
      idolModelNodes++;
      lanternY = lighthouseY + idolBounds(lighthouseIdol)[1] * IDOL_LIGHTHOUSE_LANTERN;
    } else {
      scatterProcedural("lighthouse-model", scenery.lighthouseTower, palette.instancedStucco, [{ p: [lb[0], 6, lb[2]], yaw: 0, size: [towerH, towerH, towerH] }]);
      const lh = createHeadlandLighthouseNodes([lb[0], 6, lb[2]], towerH, palette);
      builder.add(lh.crown);
      builder.add(lh.glass);
    }
    if (row) {
      builder.add(geometry.custom(dyn(beamCone([0, 0, 0], [0, -0.04, -1], 92, 10.5)), {
        name: "headland-beacon-beam",
        position: [lb[0], lanternY, lb[2]],
        material: material.custom(beamSpec(1.35, [1.0, 0.92, 0.72])),
        castShadow: false
      }).runtime({ id: "headland-beacon-beam" }));
      hasBeaconBeam = true;
    }
  }
  if (look.style === "coast" && richTown) {
    const lots = townLots(level, look, seed);
    const villas = lots.filter((l) => l.id % 2 === 0 || !richModelReady("townhouse"));
    const towns = lots.filter((l) => !villas.includes(l));
    const placeLot = (lot: TownLot): ScatterItem => ({
      p: [lot.x, lot.y, lot.z] as Vec3,
      yaw: -roadProfile(level, lot.s).heading + (lot.sign > 0 ? Math.PI : 0),
      size: [lot.h * 1.3, lot.h * 1.3, lot.h * 1.3] as Vec3
    });
    // Idol town: one instanced GLB per house variant (alternating lots), grounded unit-height models scaled like the procedural set
    const townIdol = (names: readonly string[], prefix: string, lotsOf: readonly TownLot[]): boolean => {
      const refs = names.map((key) => idol(key)).filter((ref): ref is IdolModelRef => ref !== null);
      if (!lotsOf.length || !refs.length) return false;
      refs.forEach((ref, v) => {
        const [bx, , bz] = idolBounds(ref);
        // grounded per lot: the lowest hill point under the house footprint, a skirt below it (lot.y sampled only the centre)
        const items = lotsOf.filter((_lot, i) => i % refs.length === v).map((lot) => {
          const item = placeLot(lot);
          const k = item.size[0];
          const g = groundUnder(lot.s, lot.sign * (level.width + lot.d), (bx * k) / 2, (bz * k) / 2, "hills");
          const baseY = g.min - IDOL_GROUND_SKIRT;
          idolGrounding.push({ name: `${prefix}-${lot.id}`, baseY, groundMin: g.min, groundMax: g.max });
          return { ...item, p: [item.p[0], baseY, item.p[2]] as Vec3 };
        });
        if (!items.length) return;
        builder.add(instances.model(ref, { scaleMode: "world", name: v === 0 ? prefix : `${prefix}-${v}`, transforms: items.map(scatterTransform), castShadow: true, receiveShadow: true }).runtime({ id: v === 0 ? prefix : `${prefix}-${v}` }));
        idolModelNodes++;
      });
      return true;
    };
    const villasIdol = townIdol(IDOL_VILLAS, "town-villas", villas);
    const townsIdol = townIdol(IDOL_TOWNHOUSES, "town-townhouses", towns);
    if (richModelReady("villa") && !villasIdol) {
      const villaItems = villas.map(placeLot);
      scatterProcedural("town-villas", scenery.villa.stucco, palette.instancedStucco, villaItems, { farGeo: scenery.villa.lod, farKey: "villa" });
      scatterProcedural("coastal-villa-roofs", scenery.villa.roofAndArch, palette.instancedTerracotta, villaItems, { castShadow: false });
      scatterProcedural("coastal-villa-shutters", scenery.villa.shutters, palette.instancedShutters, villaItems, { castShadow: false });
    }
    if (richModelReady("townhouse") && !townsIdol) {
      const townItems = towns.map(placeLot);
      scatterProcedural("town-townhouses", scenery.townhouse.stucco, palette.instancedTownStucco, townItems, { farGeo: scenery.townhouse.lod, farKey: "townhouse" });
      scatterProcedural("coastal-townhouse-roofs", scenery.townhouse.roofAndArch, palette.instancedTerracotta, townItems, { castShadow: false });
      scatterProcedural("coastal-townhouse-shutters", scenery.townhouse.shutters, palette.instancedShutters, townItems, { castShadow: false });
    }
  }
  if (look.style === "coast") {
    const sign = (look.seaSide * -1) as -1 | 1;
    const palms: ScatterItem[] = [], pines: ScatterItem[] = [], cypresses: ScatterItem[] = [], buttresses: ScatterItem[] = [];
    for (let s = 90; s < level.length; s += 24) {
      const r = (n: number): number => hash2(Math.floor(s) + n * 17, n + 3, seed + 505);
      if (r(1) > 0.5) {
        const d = 5 + r(2) * 10;
        const [x, , z] = roadPoint(level, s + r(3) * 12, look.seaSide * (level.width + d), 0);
        const h = 7 + r(4) * 4;
        palms.push({ p: [x, flankY(level, look, look.seaSide, "sea", seed, s + r(3) * 12, d) - 0.2, z], yaw: r(5) * Math.PI * 2, size: [h, h, h] });
      }
      if (r(6) > 0.35) {
        const d = 8 + r(7) * 46;
        const [x, , z] = roadPoint(level, s + r(8) * 12, sign * (level.width + d), 0);
        const h = 9 + r(9) * 6;
        pines.push({ p: [x, flankY(level, look, sign, "hills", seed + 101, s + r(8) * 12, d) - 0.3, z], yaw: r(10) * Math.PI * 2, size: [h, h, h] });
      }
      if (r(11) > 0.52) {
        const d = 14 + r(12) * 54;
        const [x, , z] = roadPoint(level, s + r(13) * 14, sign * (level.width + d), 0);
        const h = 10 + r(14) * 7;
        cypresses.push({ p: [x, flankY(level, look, sign, "hills", seed + 101, s + r(13) * 14, d) - 0.25, z], yaw: r(15) * Math.PI * 2, size: [h, h, h] });
      }
    }
    for (let s = 110; s < level.length; s += 78) {
      const rb = (n: number): number => hash2(Math.floor(s) + n * 23, n + 9, seed + 619);
      if (rb(1) < 0.28) continue;
      const d = 18 + rb(2) * 32;
      const [x, , z] = roadPoint(level, s + rb(3) * 18, sign * (level.width + d), 0);
      const h = 11 + rb(4) * 14;
      const w = h * (0.78 + rb(5) * 0.42);
      buttresses.push({ p: [x, flankY(level, look, sign, "hills", seed + 101, s + rb(3) * 18, d) - 1.2, z], yaw: rb(6) * Math.PI * 2, size: [w, h, w] });
    }
    const foliage = query.get("foliage") ?? "matte";
    const palmMat = foliage === "single"
      ? material.pbr({ color: "#4d7c43", roughness: 0.82, metallic: 0, clearcoat: 0, sheen: 0 })
      : palette.instancedPalmFronds;
    if (richModelReady("palm")) {
      scatterProcedural("palms", scenery.palm.fronds, palmMat, palms, { farGeo: scenery.palm.lod, farKey: "palm", wind: true });
      scatterProcedural("coastal-palm-trunks", scenery.palm.trunk, palette.instancedTreeBark, palms, { castShadow: false, wind: true });
    }
    if (richModelReady("pine")) {
      scatterProcedural("pines", scenery.pine.needles, palette.instancedPineNeedles, pines, { farGeo: scenery.pine.lod, farKey: "pine", wind: true });
      scatterProcedural("coastal-pine-trunks", scenery.pine.trunk, palette.instancedTreeBark, pines, { castShadow: false, wind: true });
      scatterProcedural("coastal-cypresses", scenery.cypress.needles, palette.instancedCypressNeedles, cypresses, { castShadow: false, wind: true });
      scatterProcedural("coastal-cypress-trunks", scenery.cypress.trunk, palette.instancedTreeBark, cypresses, { castShadow: false, wind: true });
    }
    if (row) {
      scatterProcedural("coastal-cliff-buttresses", scenery.coastalButtress, material.custom(strataSpec(look)), buttresses, { castShadow: false });
    }
  }
  if ((look.style === "coast" || look.style === "canyon") && richModelReady("boulders")) {
    const sign = (look.seaSide * -1) as -1 | 1;
    const kind = look.style === "coast" ? "hills" : "cliff";
    const rocks: ScatterItem[] = [];
    for (let s = 60; s < level.length; s += 41) {
      const r = (n: number): number => hash2(Math.floor(s) + n * 29, n + 5, seed + 707);
      if (r(1) < 0.3) continue;
      const d = 4 + r(2) * 20;
      const [x, , z] = roadPoint(level, s + r(3) * 20, sign * (level.width + d), 0);
      const h = 2.5 + r(4) * 5;
      rocks.push({ p: [x, flankY(level, look, sign, kind, seed + 101, s + r(3) * 20, d) - 0.4, z], yaw: r(5) * Math.PI * 2, size: [h * (0.9 + r(6) * 0.5), h, h * (0.9 + r(7) * 0.5)] });
    }
    scatterProcedural("boulders", scenery.boulder, palette.instancedGranite, rocks, { farGeo: scenery.boulderLod, farKey: "boulders" });
  }

  /* ---- WP-26 sculpted route landmarks (wind turbines, viaducts, Art-Deco diners, suspension towers, strata formations) ---- */
  const turbineHubs: Vec3[] = [];
  if (row && enabled("landmarks")) {
    const landBase = (p: LandmarkPlacement): Vec3 => {
      const [x, , z] = roadPoint(level, p.s, p.l, 0);
      const side = (Math.sign(p.l) || 1) as -1 | 1;
      const d = Math.max(0, Math.abs(p.l) - width);
      const kind = side === look.seaSide ? seaKind : look.style === "coast" ? "hills" : "cliff";
      const y = look.style === "skyway" ? p.y : flankY(level, look, side, kind, side === look.seaSide ? seed : seed + 101, p.s, d) + p.y;
      return [x, y, z];
    };
    const place = (kind: LandmarkKind, lift = 0.5) => landmarkPlacements(kind, level.length, width, look.seaSide, seed).map((p) => {
      const b = landBase(p);
      return { position: [b[0], b[1] + p.size[1] * lift, b[2]] as Vec3, rotation: [0, p.yaw - roadProfile(level, p.s).heading, 0] as Vec3, scale: [...p.size] as Vec3 };
    });
    const pbr = (color: string, roughness = 0.85, metallic = 0) => material.pbr({ color, roughness, metallic, clearcoat: 0, sheen: 0 });
    const placeGrounded = (kind: LandmarkKind, sizeOf: (p: LandmarkPlacement) => Vec3): ScatterItem[] =>
      landmarkPlacements(kind, level.length, width, look.seaSide, seed).map((p) => ({
        p: landBase(p),
        yaw: p.yaw - roadProfile(level, p.s).heading,
        size: sizeOf(p)
      }));

    const dinerIdol = idol(IDOL_DINER);
    const addDiners = (prefix: string): void => {
      landmarkPlacements("roadside-diner", level.length, width, look.seaSide, seed).forEach((p, idx) => {
        if (dinerIdol) {
          // Idol diner, its front (+Z) turned to the road it serves
          const [dbx, , dbz] = idolBounds(dinerIdol);
          // grounded: the diner faces the road (its width runs along it); lowest flank point under the footprint, minus a skirt
          const g = groundUnder(p.s, p.l, (dbx * p.size[0]) / 2, (dbz * p.size[0]) / 2);
          const at: Vec3 = [landBase(p)[0], g.min - IDOL_GROUND_SKIRT, landBase(p)[2]], road = roadPoint(level, p.s, 0, 0);
          idolGrounding.push({ name: `${prefix}-diner-${idx}`, baseY: at[1], groundMin: g.min, groundMax: g.max });
          builder.add(model(dinerIdol, { scaleMode: "world", name: `${prefix}-diner-${idx}`, position: at, rotation: [0, Math.atan2(road[0] - at[0], road[2] - at[2]), 0], scale: p.size[0], castShadow: true, receiveShadow: true }));
          idolModelNodes++;
          return;
        }
        const dNodes = createRoadsideDinerNodes(`${prefix}-diner-${idx}`, landBase(p), p.yaw - roadProfile(level, p.s).heading, p.size[0], palette);
        builder.add(dNodes.diner);
        builder.add(dNodes.glass);
      });
    };
    if (look.style === "coast") {
      const towers = place("turbine");
      builder.add(instances.custom(dynProc(scenery.turbineTower) as never, { name: "turbine-towers", transforms: towers, material: palette.instancedTurbineSteel, castShadow: false } as never));
      builder.add(instances.custom(dynProc(scenery.turbineNacelle) as never, {
        name: "turbine-nacelles",
        transforms: towers.map((t) => ({ position: [t.position[0], t.position[1] + t.scale[1] / 2 + 1, t.position[2]] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [5.4, 2.5, 2.5] as Vec3 })),
        material: palette.instancedTurbineSteel,
        castShadow: false
      } as never));
      for (const t of towers) turbineHubs.push([t.position[0] - 3, t.position[1] + t.scale[1] / 2 + 1, t.position[2]]);
      if (idolOn) {
        const stackTransforms = placeGrounded("sea-stack", (p) => [p.size[0] / 1.07, p.size[1] / 1.9, p.size[2] / 0.98])
          .map(scatterTransform);
        builder.add(instances.model(MESHY_ASSETS.swSeaStack, { name: "sea-stacks-meshy", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: true, transforms: stackTransforms }));
      } else {
        scatterProcedural("sea-stacks", scenery.seaStack, material.custom(strataSpec(look)), placeGrounded("sea-stack", (p) => [p.size[0], p.size[1], p.size[2]]), { castShadow: false });
      }
      // Multi-material arched stone coastal viaducts, Art-Deco roadside diners & suspension bridge towers
      const viaductIdol = idol(IDOL_VIADUCT);
      landmarkPlacements("coastal-viaduct", level.length, width, look.seaSide, seed).forEach((p, idx) => {
        if (viaductIdol) {
          // Idol arcade: spans along local x like the procedural viaduct (metres, same placement scale)
          // grounded: the arcade spans across the road side (yaw +pi/2), its piers on the lowest flank point under it
          const [vbx, , vbz] = idolBounds(viaductIdol);
          const g = groundUnder(p.s, p.l, (vbz * p.size[2]) / 2, (vbx * p.size[0]) / 2);
          const vAt: Vec3 = [landBase(p)[0], g.min - IDOL_GROUND_SKIRT, landBase(p)[2]];
          idolGrounding.push({ name: `coastal-viaduct-${idx}`, baseY: vAt[1], groundMin: g.min, groundMax: g.max });
          builder.add(model(viaductIdol, { scaleMode: "world", name: `coastal-viaduct-${idx}`, position: vAt, rotation: [0, p.yaw - roadProfile(level, p.s).heading, 0], scale: [p.size[0], p.size[1], p.size[2]], castShadow: false, receiveShadow: true }));
          idolModelNodes++;
          return;
        }
        builder.add(createCoastalViaductNode(`coastal-viaduct-${idx}`, landBase(p), p.yaw - roadProfile(level, p.s).heading, [p.size[0], p.size[1], p.size[2]], palette));
      });
      addDiners("coastal");
      landmarkPlacements("suspension-tower", level.length, width, look.seaSide, seed).forEach((p, idx) => {
        builder.add(createSuspensionBridgeTowerNode(`coastal-suspension-tower-${idx}`, landBase(p), p.yaw - roadProfile(level, p.s).heading, [p.size[0], p.size[1], p.size[2]], palette));
      });
    } else if (look.style === "canyon") {
      builder.add(instances.custom(dynProc(scenery.mesa) as never, { name: "mesas", transforms: place("mesa"), material: material.custom(strataSpec(look, 2.6, 0.62)), castShadow: false } as never));
      scatterProcedural("hoodoos", scenery.hoodoo, material.custom(strataSpec(look, 3.8, 0.58)), placeGrounded("hoodoo", (p) => [p.size[0] * 1.25, p.size[1], p.size[2] * 1.25]), { castShadow: false });
      scatterProcedural("arch", scenery.sandstoneArch, material.custom(strataSpec(look, 3.0, 0.54)), placeGrounded("arch", (p) => [p.size[0] / 1.8, p.size[1] * 0.72, p.size[0] / 1.8]), { castShadow: false });
      builder.add(instances.custom(dynProc(scenery.latticeMast) as never, { name: "uplink-masts", transforms: place("uplink-mast"), material: palette.instancedGalvanizedTruss, castShadow: false } as never));
      addDiners("canyon");
    } else {
      if (arcologyOn) {
        const arcoItems = arcologySpots.map((p): ScatterItem => ({ p: landBase(p), yaw: p.yaw - roadProfile(level, p.s).heading, size: [p.size[1], p.size[1], p.size[1]] as Vec3 }));
        scatterProcedural("arcology-towers", scenery.arcologyBody, palette.instancedArcologyBody, arcoItems, { castShadow: false });
        scatterProcedural("arcology-curtain-glass", scenery.arcologyGlass, palette.instancedArcologyGlass, arcoItems, { castShadow: false });
      }
      const masts = place("antenna");
      builder.add(instances.custom(dynProc(scenery.latticeMast) as never, { name: "antenna-masts", transforms: masts, material: palette.instancedGalvanizedTruss, castShadow: false } as never));
      builder.add(instances.sphere({ name: "antenna-beacons", transforms: masts.map((m) => ({ position: [m.position[0], m.position[1] + m.scale[1] / 2 + 1, m.position[2]] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [2.4, 2.4, 2.4] as Vec3 })), material: material.pbr({ color: "#3a0a06", roughness: 0.4, emissive: row.gantry.glow, emissiveIntensity: 3, clearcoat: 0, sheen: 0 }), castShadow: false }));
      const rings = landmarkPlacements("tube-ring", level.length, width, look.seaSide, seed).map((p) => {
        const c = roadPoint(level, p.s, 0, p.size[1] * 0.42);
        return { position: c, rotation: [0, -roadProfile(level, p.s).heading, 0] as Vec3, scale: [p.size[0], p.size[1], 60] as Vec3 };
      });
      builder.add(instances.torus({ name: "tube-rings", transforms: rings, material: pbr("#cfd8de", 0.3, 0.8), castShadow: false }));
      landmarkPlacements("suspension-tower", level.length, width, look.seaSide, seed).forEach((p, idx) => {
        builder.add(createSuspensionBridgeTowerNode(`skyway-suspension-tower-${idx}`, landBase(p), p.yaw - roadProfile(level, p.s).heading, [p.size[0], p.size[1], p.size[2]], palette));
      });
    }
  }
  // RH47-15: sculpted twisted-airfoil turbine rotors (one batched mesh of blades, spun in the runtime)
  const bladeData = scenery.turbineBlade;
  const rotors = turbineHubs.length
    ? batched.mesh({
        name: "turbine-rotors",
        maxInstances: turbineHubs.length * ROTOR_BLADES + 4,
        maxVertices: bladeData.positions.length / 3 + 32,
        maxIndices: bladeData.indices.length + 32,
        material: palette.instancedTurbineSteel
      })
    : null;
  const rotorGeo = rotors ? rotors.addGeometry(dynProc(bladeData)) : -1;
  const rotorSlots = rotors ? turbineHubs.flatMap(() => Array.from({ length: ROTOR_BLADES }, () => rotors.addInstance(rotorGeo))) : [];
  if (rotors) builder.add(rotors);

  /* ---- ocean + shallow turquoise coastal cove shelf (`dualAnimatedWaterSpec`) ---- */
  const mid = roadPoint(level, level.length / 2, 0, 0);
  // RH47-06: Halo's plane is the city carpet under the skyway; the coast routes keep the sea (one program either way).
  builder.add(primitives.plane({ name: look.cityCarpet ? "city-carpet" : "water", position: [mid[0], 0, mid[2]], size: 9000, material: material.custom(look.cityCarpet ? citySpec(look) : waterSpec(look)) }));
  if (row && look.style === "coast") {
    const coveP = roadPoint(level, level.length * 0.45, look.seaSide * (width + 135), 0);
    builder.add(primitives.plane({ name: "cove-shelf", position: [coveP[0], 0.06, coveP[2]], size: [260, 1, 920], material: material.custom(coveWaterSpec(look)), castShadow: false, receiveShadow: false }));
  }

  /* ---- relay gates, data cells, hazards ---- */
  const gantry = gantryColours(look);
  const gateMat = () => material.custom(solidSpec(look, gantry.frame, gantry.glow, gantry.glowAmount, 0.4, 0, 0, row ? 1 : 0));
  level.gates.forEach((g, i) => {
    const psi = -roadProfile(level, g.s).heading;
    const base = roadPoint(level, g.s, 0, 0);
    const barH = gateBarHeight(level, i);
    for (const side of [-1, 1]) {
      const p = roadPoint(level, g.s, side * (width - 0.4), barH / 2);
      const post = primitives.box({ name: `gate-post-${i}-${side}`, position: p, rotation: [0, psi, 0], size: [0.7, barH, 0.7], material: gateMat(), castShadow: row !== null });
      builder.add(row ? post.runtime({ id: `gate-post-${i}-${side}` }) : post);
    }
    const bar = primitives.box({ name: `gate-bar-${i}`, position: [base[0], base[1] + barH, base[2]], rotation: [0, psi, 0], size: [width * 2, 0.6, 0.6], material: gateMat(), castShadow: row !== null });
    builder.add(row ? bar.runtime({ id: `gate-bar-${i}` }) : bar);
    // phase 4: on the GU47 looks the relay gate throws its frame across the asphalt as the car drives under it (rubric shadows)
    // RH47-17: the relay's name in SDF text under the bar (salt white, signal-red glow), only the next gate's sign shows.
    if (row) {
      const text = signText(g.name);
      builder.add(text3D(text, {
        name: `gate-sign-${i}`, size: SIGN_SIZE, depth: SIGN_DEPTH, letterSpacing: SIGN_LETTER_SPACING, backend: "sdf",
        sdfStyle: { glowRadiusEm: 0.12 }, position: signOrigin([base[0], base[1] + barH - SIGN_DROP, base[2]], psi, signSpan(text)), rotation: [0, psi, 0],
        material: material.emissive({ color: SALTWIND_PALETTE.saltWhite, emissive: SALTWIND_PALETTE.saltWhite, emissiveIntensity: 0.8 }),
        castShadow: false
      }).runtime({ id: `gate-sign-${i}` }));
    }
  });
  // RH47-02 (Halo): cool gantry points ride with the next relay gate (two lights, unshadowed; moved in the runtime).
  const gantryPoints = row?.gantryPoints ?? null;
  const gantryLightAt = (gateIndex: number, k: number): Vec3 => {
    const gi = Math.min(level.gates.length - 1, Math.max(0, gateIndex));
    return roadPoint(level, level.gates[gi]!.s, (k === 0 ? -1 : 1) * (width - 1.2), gateBarHeight(level, gi) - 1.5);
  };
  if (gantryPoints) {
    for (let k = 0; k < gantryPoints.count; k++) {
      builder.add(lights.point({ name: `gantry-light-${k}`, position: gantryLightAt(0, k), color: gantryPoints.color, intensity: gantryPoints.intensity, distance: gantryPoints.distance, shadow: false }).runtime({ id: `gantry-light-${k}` }));
    }
  }
  const cellTransforms = level.cells.map((c) => ({
    position: roadPoint(level, c.s, c.l, c.h),
    rotation: [0, 0, 0] as Vec3,
    scale: [1.7, 1.7, 1.7] as Vec3
  }));
  if (cellTransforms.length > 0) {
    builder.add(
      instances.sphere({
        name: "data-cells",
        transforms: cellTransforms,
        material: material.pbr({
          color: "#f3b548",
          roughness: 0.32,
          metallic: 0.25,
          emissive: "#ffa31a",
          emissiveIntensity: 3.4,
          clearcoat: 0,
          sheen: 0
        }),
        castShadow: false
      }).runtime({ id: "data-cells" })
    );
  }
  const ventHazards = level.hazards.filter((h) => h.type === "vent");
  const pylonHazards = level.hazards.filter((h) => h.type !== "vent");
  if (ventHazards.length > 0) {
    // the vent jet: one runtime column per vent, shown while it blows (ventActive), over an always-drawn grate on the road
    const ventMat = material.pbr({ color: "#6fe4e6", roughness: 0.42, emissive: "#6fe4e6", emissiveIntensity: 1.0, clearcoat: 0, sheen: 0 });
    ventHazards.forEach((h, i) => {
      builder.add(primitives.cylinder({ name: `hazard-vent-${i}`, position: roadPoint(level, h.s, h.l, hazardTop(h) / 2), rotation: [0, 0, 0], size: [h.r * 2, hazardTop(h), h.r * 2], material: ventMat, castShadow: false }).runtime({ id: `hazard-vent-${i}` }));
    });
    builder.add(instances.cylinder({
      name: "hazards-vent-grate",
      transforms: ventHazards.map((h) => ({ position: roadPoint(level, h.s, h.l, 0.03), rotation: [0, 0, 0] as Vec3, scale: [h.r * 2, 0.06, h.r * 2] as Vec3 })),
      material: material.pbr({ color: "#2f6f72", roughness: 0.6, emissive: "#6fe4e6", emissiveIntensity: 0.35, clearcoat: 0, sheen: 0 }),
      castShadow: false
    }));
  }
  if (pylonHazards.length > 0) {
    builder.add(
      instances.cylinder({
        name: "hazards-pylon",
        transforms: pylonHazards.map((h) => ({
          position: roadPoint(level, h.s, h.l, hazardTop(h) / 2),
          rotation: [0, 0, 0] as Vec3,
          scale: [h.r * 2, hazardTop(h), h.r * 2] as Vec3
        })),
        material: material.pbr({
          color: "#e34a3a",
          roughness: 0.45,
          emissive: "#e34a3a",
          emissiveIntensity: 0.6,
          clearcoat: 0,
          sheen: 0
        }),
        castShadow: false
      })
    );
  }

  /* ---- vehicles: sculpted multi-material highway traffic + fallback cars + articulated rigs ---- */
  const layout = levelLayout(level);
  const defs: VehicleDef[] = [];
  const addDef = (piece: string, variant: number): number => {
    const idx = defs.length;
    const idolKey = idolOn ? idolVehicleKey(piece, idx) : null;
    const trafficClass = idolKey ? null : trafficClassFor(piece, idx, richModelReady);
    const car = idolKey || trafficClass ? null : carFor(piece, idx);
    const paint = row ? SALT_FADED_PAINT : CAR_COLOURS;
    defs.push({
      piece,
      variant,
      car,
      trafficClass,
      idol: idolKey,
      colour: (car || trafficClass)
        ? paint[(idx * 7 + piece.length) % paint.length]!
        : (RIG_COLOURS[piece] ?? "#cccccc")
    });
    return idx;
  };
  const lineupDefs = layout.vehicles.map((v) => addDef(v.piece, v.v));
  const trafficDefs = level.traffic.map((t) => addDef(t.piece, t.v || 0));

  const usedCars = new Set<CarKey>();
  for (const d of defs) if (d.car) usedCars.add(d.car);
  const carCount = defs.filter((d) => d.car).length;
  const trafficKeys = [...new Set(defs.flatMap((d) => (d.trafficClass ? [d.trafficClass] : [])))];
  const trafficVehicleCount = defs.filter((d) => d.trafficClass !== null).length;
  const groupHandles = new Map<CarGroup, { mesh: ReturnType<typeof batched.mesh>; geo: Map<CarKey, number> }>();
  const groupMaterial = (g: CarGroup) => {
    switch (g) {
      case "paint": return row
        ? palette.trafficCarPaint
        : material.carPaint({ color: "#ffffff", roughness: 0.3, metallic: 0.55 });
      case "trim": return row
        ? palette.anisotropicChrome
        : material.pbr({ color: "#16181d", roughness: 0.62, metallic: 0.35 });
      case "glass": return row
        ? palette.trafficCabinGlass
        : material.pbr({ color: "#0a1119", roughness: 0.06, metallic: 0.95 });
      case "head": return row
        ? palette.headlampGlow
        : material.pbr({ color: "#fff6dc", roughness: 0.2, emissive: "#fff2c8", emissiveIntensity: 5 });
      case "tail": return row
        ? palette.taillampRuby
        : material.pbr({ color: "#4a0508", roughness: 0.3, emissive: "#ff1a10", emissiveIntensity: 4 });
    }
  };
  let geometryTotal = 0;
  for (const g of CAR_GROUPS) {
    let vertices = 0, indices = 0;
    for (const car of usedCars) { const data = carGroup(car, g); if (data) { vertices += data.positions.length / 3; indices += data.indices.length; } }
    if (!vertices) continue;
    const mesh = batched.mesh({ name: `vehicles-${g}`, maxInstances: carCount + 8, maxVertices: vertices + 64, maxIndices: indices + 64, material: groupMaterial(g) });
    const geo = new Map<CarKey, number>();
    for (const car of usedCars) {
      const data = carGroup(car, g);
      if (!data) continue;
      geo.set(car, mesh.addGeometry(geometry.dynamic({ positions: data.positions, normals: data.normals, uvs: new Float32Array((data.positions.length / 3) * 2), indices: data.indices })));
      geometryTotal++;
    }
    builder.add(g === "glass" && row ? ({ ...mesh.toJSON(), castShadow: false } as never) : mesh);
    groupHandles.set(g, { mesh, geo });
  }
  /* WP-26 sculpted highway traffic: per-class carPaint body + `-far` unshadowed LOD + shared multi-material companion batches */
  const trafficBatches = new Map<ProceduralTrafficKey, { mesh: ReturnType<typeof batched.mesh>; geo: number; far?: { mesh: ReturnType<typeof batched.mesh>; geo: number } }>();
  for (const key of trafficKeys) {
    const veh = getProceduralTrafficVehicle(key);
    const count = defs.filter((d) => d.trafficClass === key).length;
    const paintMat = row ? palette.trafficCarPaint : material.carPaint({ color: "#ffffff", roughness: 0.32, metallic: 0.48 });
    const mesh = batched.mesh({ name: `vehicles-${key}`, maxInstances: count + 8, maxVertices: veh.paint.positions.length / 3 + 64, maxIndices: veh.paint.indices.length + 64, material: paintMat });
    const geo = mesh.addGeometry(dynProc(veh.paint));
    builder.add(mesh);
    geometryTotal++;
    // phase 6 LOD: the same vehicles beyond LOD_NEAR_M, unshadowed (each slot is visible in exactly one of the two meshes)
    let far: { mesh: ReturnType<typeof batched.mesh>; geo: number } | undefined;
    if (farLodReady(key)) {
      const farMesh = batched.mesh({ name: `vehicles-${key}-far`, maxInstances: count + 8, maxVertices: veh.lod.positions.length / 3 + 64, maxIndices: veh.lod.indices.length + 64, material: palette.trafficFarPaint });
      far = { mesh: farMesh, geo: farMesh.addGeometry(dynProc(veh.lod)) };
      builder.add({ ...farMesh.toJSON(), castShadow: false } as never);
    }
    trafficBatches.set(key, { mesh, geo, ...(far ? { far } : {}) });
  }
  type TrafficDetailGroup = "trim" | "tires" | "glass" | "head" | "tail";
  const trafficDetailBatches = new Map<TrafficDetailGroup, { mesh: ReturnType<typeof batched.mesh>; geo: Map<ProceduralTrafficKey, number> }>();
  if (trafficKeys.length > 0) {
    const detailSpecs: readonly { readonly group: TrafficDetailGroup; readonly mat: AuraMaterialSpec; readonly castShadow: boolean }[] = [
      { group: "trim", mat: row ? palette.anisotropicChrome : material.pbr({ color: "#c4ccd6", roughness: 0.28, metallic: 0.85 }), castShadow: false },
      { group: "tires", mat: palette.tireRubber, castShadow: true },
      { group: "glass", mat: row ? palette.trafficCabinGlass : material.pbr({ color: "#0b131d", roughness: 0.08, metallic: 0.9 }), castShadow: false },
      { group: "head", mat: row ? palette.headlampGlow : material.pbr({ color: "#fff6dc", roughness: 0.2, emissive: "#fff2c8", emissiveIntensity: 5 }), castShadow: false },
      { group: "tail", mat: row ? palette.taillampRuby : material.pbr({ color: "#4a0508", roughness: 0.3, emissive: "#ff1a10", emissiveIntensity: 4 }), castShadow: false }
    ];
    for (const spec of detailSpecs) {
      let verts = 0, inds = 0;
      for (const key of trafficKeys) {
        const part = getProceduralTrafficVehicle(key)[spec.group];
        verts += part.positions.length / 3;
        inds += part.indices.length;
      }
      if (!verts) continue;
      const detailMesh = batched.mesh({
        name: `vehicles-proc-${spec.group}`,
        maxInstances: trafficVehicleCount + 8,
        maxVertices: verts + 64,
        maxIndices: inds + 64,
        material: spec.mat
      });
      const geoMap = new Map<ProceduralTrafficKey, number>();
      for (const key of trafficKeys) {
        const part = getProceduralTrafficVehicle(key)[spec.group];
        if (!part.indices.length) continue;
        geoMap.set(key, detailMesh.addGeometry(dynProc(part)));
        geometryTotal++;
      }
      builder.add(spec.castShadow ? detailMesh : ({ ...detailMesh.toJSON(), castShadow: false } as never));
      trafficDetailBatches.set(spec.group, { mesh: detailMesh, geo: geoMap });
    }
  }
  /* Idol vehicles: one `instances.model` per generated body (colour variants are separate GLBs), every slot placed each frame
   * from the sim's collision box: the grounded GLB is scaled per axis onto the box and turned by pi (GLB +Z front, game -Z). */
  interface IdolPool { readonly id: string; readonly ref: IdolModelRef; readonly size: readonly [number, number, number]; readonly specs: { position: Vec3; rotation: Vec3; scale: Vec3 }[]; dirty: boolean }
  /** Spinning overlay wheels of one Idol vehicle (rolling-wheels pass): its hubs, first overlay slot, drawn angle, last s. */
  interface IdolWheels { readonly hubs: readonly WheelHub[]; readonly start: number; angle: number; lastS: number }
  interface IdolSlot { readonly pool: IdolPool; readonly index: number; readonly box: LocalBox; readonly wheels: IdolWheels | null }
  const wheelSpecs2: WheelInstance[] = [];
  const parkWheel = (): WheelInstance => ({ position: [0, -80, 0], rotation: [0, 0, 0], scale: [1e-4, 1e-4, 1e-4] });
  const idolPools = new Map<string, IdolPool>();
  for (const d of defs) {
    if (!d.idol) continue;
    let pool = idolPools.get(d.idol);
    if (!pool) {
      const ref = idolAsset(d.idol)!;
      pool = { id: `vehicles-idol-${d.idol}`, ref, size: idolBounds(ref), specs: [], dirty: true };
      idolPools.set(d.idol, pool);
    }
    pool.specs.push({ position: [0, -80, 0], rotation: [0, 0, 0], scale: [1e-4, 1e-4, 1e-4] });
  }
  const idolCursor = new Map<string, number>();
  const idolSlotFor = (def: VehicleDef): IdolSlot | null => {
    if (!def.idol) return null;
    const pool = idolPools.get(def.idol)!;
    const index = idolCursor.get(def.idol) ?? 0;
    idolCursor.set(def.idol, index + 1);
    const hubs = IDOL_TRAFFIC_HUBS[def.idol];
    let wheels: IdolWheels | null = null;
    if (hubs) {
      wheels = { hubs, start: wheelSpecs2.length, angle: 0, lastS: Number.NaN };
      for (let k = 0; k < hubs.length * 2; k++) wheelSpecs2.push(parkWheel());
    }
    return { pool, index, box: unionBox(pieceSpec(def.piece, def.variant)!.boxes), wheels };
  };
  const trafficClearcoatOverrides = [{ clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.55 }] as const;
  const semiClearcoatMetallicOverrides = [{ roughness: 0.26, metallic: 0.32, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.6 }] as const;
  for (const pool of idolPools.values()) {
    const isHeavyCab = /swSemi|swTractor/i.test(pool.id);
    builder.add(instances.model(pool.ref, { scaleMode: "world", name: pool.id, transforms: pool.specs as AuraTransformSpec[], castShadow: true, receiveShadow: true, materialOverrides: isHeavyCab ? semiClearcoatMetallicOverrides : trafficClearcoatOverrides }).runtime({ id: pool.id }));
    geometryTotal++;
    idolModelNodes++;
  }
  const rigDefs = defs.filter((d) => !d.car && !d.trafficClass && !d.idol);
  const rigDetail = new Map<VehicleDef, ReturnType<typeof rigParts>>();
  rigDefs.forEach((d, i) => rigDetail.set(d, rigParts(d.piece, pieceSpec(d.piece, d.variant)!.boxes, d.colour, CAB_COLOURS[i % CAB_COLOURS.length]!)));
  const rigPartTotal = [...rigDetail.values()].reduce((n, r) => n + r.parts.length, 0);
  const rigs = batched.mesh({
    name: "vehicles-rigs",
    maxInstances: rigPartTotal + 8,
    maxVertices: 64,
    maxIndices: 64,
    material: row
      ? material.carPaint({ color: "#ffffff", roughness: 0.22, metallic: 0.48, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.4 })
      : material.pbr({ color: "#ffffff", roughness: 0.52, metallic: 0.15 })
  });
  const rigGeo = rigs.addGeometry("box");
  geometryTotal++;
  builder.add(rigs);
  // Night looks: the Idol bodies' baked tail lamps do not glow, so each gets a pair of emissive lamp bars on its rear face
  const idolTailsOn = look.night > 0;
  const idolTailCount = idolTailsOn ? defs.filter((d) => d.idol).length * 2 : 0;
  const rigLights = batched.mesh({ name: "vehicles-rig-lights", maxInstances: rigDefs.length * 2 + idolTailCount + 8, maxVertices: 64, maxIndices: 64, material: groupMaterial("tail") });
  const rigLightGeo = rigLights.addGeometry("box");
  geometryTotal++;
  builder.add(rigLights);
  const rigHeads = batched.mesh({ name: "vehicles-rig-heads", maxInstances: rigDefs.length * 2 + 8, maxVertices: 64, maxIndices: 64, material: groupMaterial("head") });
  const rigHeadGeo = rigHeads.addGeometry("box");
  geometryTotal++;
  builder.add(rigHeads);

  interface Slot { readonly mesh: SlotMesh; readonly slot: number; readonly box: LocalBox; readonly size: Vec3; readonly at: Vec3; near: boolean | null; readonly nearOnly?: boolean; readonly far?: { readonly mesh: SlotMesh; readonly slot: number } }
  const slotsFor = (def: VehicleDef): Slot[] => {
    const slots: Slot[] = [];
    if (def.trafficClass) {
      const box = unionBox(pieceSpec(def.piece, def.variant)!.boxes);
      const handle = trafficBatches.get(def.trafficClass)!;
      const slot = handle.mesh.addInstance(handle.geo);
      handle.mesh.setColorAt(slot, def.colour);
      let far: { mesh: SlotMesh; slot: number } | undefined;
      if (handle.far) {
        const farSlot = handle.far.mesh.addInstance(handle.far.geo);
        handle.far.mesh.setColorAt(farSlot, def.colour);
        far = { mesh: handle.far.mesh, slot: farSlot };
      }
      slots.push({ mesh: handle.mesh, slot, box, size: [0, 0, 0], at: [0, 0, 0], near: null, ...(far ? { far } : {}) });
      for (const detail of trafficDetailBatches.values()) {
        const dGeo = detail.geo.get(def.trafficClass);
        if (dGeo === undefined) continue;
        const dSlot = detail.mesh.addInstance(dGeo);
        slots.push({ mesh: detail.mesh, slot: dSlot, box, size: [0, 0, 0], at: [0, 0, 0], near: null, ...(far ? { nearOnly: true } : {}) });
      }
    } else if (def.car) {
      const box = unionBox(pieceSpec(def.piece, def.variant)!.boxes);
      for (const g of CAR_GROUPS) {
        const handle = groupHandles.get(g);
        const geo = handle?.geo.get(def.car);
        if (!handle || geo === undefined) continue;
        const slot = handle.mesh.addInstance(geo);
        if (g === "paint") handle.mesh.setColorAt(slot, def.colour);
        slots.push({ mesh: handle.mesh, slot, box, size: [0, 0, 0], at: [0, 0, 0], near: null });
      }
    } else if (def.idol) {
      if (idolTailsOn) {
        const u = unionBox(pieceSpec(def.piece, def.variant)!.boxes);
        const halfW = (u.max[0]! - u.min[0]!) / 2, h = u.max[1]!, rear = u.max[2]!;
        const y = Math.min(0.62 * h, 1.05);
        for (const sx of [-1, 1]) {
          const x0 = sx * (halfW - 0.36), x1 = sx * (halfW - 0.08);
          const tail: LocalBox = { min: [Math.min(x0, x1), y - 0.07, rear - 0.02], max: [Math.max(x0, x1), y + 0.07, rear + 0.03] };
          slots.push({ mesh: rigLights, slot: rigLights.addInstance(rigLightGeo), box: tail, size: [0, 0, 0], at: [0, 0, 0], near: null });
        }
      }
    } else {
      const detail = rigDetail.get(def) ?? rigParts(def.piece, pieceSpec(def.piece, def.variant)!.boxes, def.colour, CAB_COLOURS[0]!);
      for (const part of detail.parts) {
        const slot = rigs.addInstance(rigGeo);
        rigs.setColorAt(slot, part.colour);
        slots.push({ mesh: rigs, slot, box: part.box, size: [0, 0, 0], at: [0, 0, 0], near: null });
      }
      for (const b of detail.tails) slots.push({ mesh: rigLights, slot: rigLights.addInstance(rigLightGeo), box: b, size: [0, 0, 0], at: [0, 0, 0], near: null });
      for (const b of detail.heads) slots.push({ mesh: rigHeads, slot: rigHeads.addInstance(rigHeadGeo), box: b, size: [0, 0, 0], at: [0, 0, 0], near: null });
    }
    return slots;
  };
  const lineupSlots = lineupDefs.map((di) => slotsFor(defs[di]!));
  const trafficSlots = trafficDefs.map((di) => slotsFor(defs[di]!));
  const lineupIdol = lineupDefs.map((di) => idolSlotFor(defs[di]!));
  const trafficIdol = trafficDefs.map((di) => idolSlotFor(defs[di]!));
  /* Rolling-wheels pass: the Idol bodies' baked wheels are one rigid mesh, so every Idol car, pickup, bus and tractor gets
   * instanced overlay wheels (treaded tyre + five-spoke alloy rim, unit radius and width, axle X) laid over its baked
   * wheels at hubs measured on the GLB, plus a spoke-blur disc while the wheel turns faster than BLUR_RAD_S. */
  const wheelBlurSpecs: WheelInstance[] = wheelSpecs2.map(parkWheel);
  const wheelOverlayIds = wheelSpecs2.length ? ["vehicles-idol-tyres", "vehicles-idol-rims", "vehicles-idol-wheel-blur"] as const : null;
  if (wheelOverlayIds) {
    builder.add(instances.custom(dynRig(buildTreadTyreMesh(1, 1)) as never, { name: wheelOverlayIds[0], transforms: wheelSpecs2 as AuraTransformSpec[], material: material.pbr({ color: "#141518", roughness: 0.9, metallic: 0, clearcoat: 0, sheen: 0 }), castShadow: false } as never).runtime({ id: wheelOverlayIds[0] }));
    builder.add(instances.custom(dynRig(buildAlloyRimMesh(1, 1, TRAFFIC_SPOKES)) as never, { name: wheelOverlayIds[1], transforms: wheelSpecs2 as AuraTransformSpec[], material: material.pbr({ color: "#c7cbd2", roughness: 0.32, metallic: 0.85, clearcoat: 0, sheen: 0 }), castShadow: false } as never).runtime({ id: wheelOverlayIds[1] }));
    builder.add(instances.custom(dynRig(buildBlurDiscMesh(0.6, 24, 0.53)) as never, { name: wheelOverlayIds[2], transforms: wheelBlurSpecs as AuraTransformSpec[], material: material.pbr({ color: "#9a9ea6", roughness: 0.5, metallic: 0.5, clearcoat: 0, sheen: 0, opacity: 0.5 }), castShadow: false, receiveShadow: false } as never).runtime({ id: wheelOverlayIds[2] }));
    geometryTotal += 3;
  }
  const idolSlotCount = [...lineupIdol, ...trafficIdol].filter(Boolean).length;
  const slotTotal = [...lineupSlots, ...trafficSlots].reduce((n, s) => n + s.length, 0) + idolSlotCount;

  /* ---- Legacy fallback sports car (`?look=original` without rich player) ---- */
  const nativeSize: readonly [number, number, number] = heroSculpted
    ? [ROADSTER_HALF_W * 2, ROADSTER_HEIGHT, ROADSTER_HALF_L * 2]
    : carNativeSize("sportsCar");
  const playerHeight = heroSculpted ? ROADSTER_HEIGHT : nativeSize[1] * PLAYER_SCALE;
  if (!heroSculpted && !legacyRichPlayer) {
    const playerPaint = material.carPaint({ color: "#1b5e63", roughness: 0.18, metallic: 0.62, clearcoat: 1, clearcoatRoughness: 0.04 });
    for (const g of CAR_GROUPS) {
      const data = carGroup("sportsCar", g);
      if (!data) continue;
      builder.add(geometry.custom(
        geometry.dynamic({ positions: data.positions, normals: data.normals, uvs: new Float32Array((data.positions.length / 3) * 2), indices: data.indices }),
        { name: `car-${g}`, material: g === "paint" ? playerPaint : groupMaterial(g), ...(g === "glass" && row ? { castShadow: false } : {}) }
      ).runtime({ id: `car-${g}` }));
      playerIds.push(`car-${g}`);
    }
  }

  /* ---- GU47 RH47-03: contact blob under the roadster (one plane, fades with ride height) ---- */
  if (row) {
    const blobW = heroSculpted ? ROADSTER_HALF_W * 2 * 1.45 : nativeSize[0] * PLAYER_SCALE * 1.5;
    const blobL = heroSculpted ? ROADSTER_HALF_L * 2 * 1.22 : nativeSize[2] * PLAYER_SCALE * 1.25;
    builder.add(primitives.plane({ name: "car-blob", position: roadPoint(level, 0, 0, 0.04), size: [blobW, 1, blobL], material: material.custom(blobSpec(row ? 0.8 : 0.55)), castShadow: false, receiveShadow: false }).runtime({ id: "car-blob" }));
  }

  /* ---- headlight beams, twin cobalt-amber afterburner cones, tamed ground-hugging tire wisps & flipbook sparks ---- */
  const lampX = heroSculpted ? 0.68 : (nativeSize[0] * PLAYER_SCALE) / 2 - 0.4;
  const lampY = heroSculpted ? -0.02 : -playerHeight * 0.18;
  const lampZ = heroSculpted ? -ROADSTER_HALF_L + 0.08 : -(nativeSize[2] * PLAYER_SCALE) / 2 + 0.1;
  const beamDir: Vec3 = [0, -0.05, -1];
  for (const sx of [-1, 1]) {
    builder.add(geometry.custom(dyn(beamCone([sx * lampX, lampY, lampZ], beamDir, 38, 4.2)), { name: `beam-${sx}`, material: material.custom(beamSpec(look.beam * 0.2)) }).runtime({ id: `beam-${sx}` }));
    if (row) {
      builder.add(geometry.custom(dyn(beamCone([sx * 0.44, -0.24, ROADSTER_HALF_L + 0.04], [0, 0.02, 1], 3.4, 0.22)), {
        name: `boost-${sx}`, material: material.custom(beamSpec(1.85, [0.42, 0.78, 1.0])), castShadow: false
      }).runtime({ id: `boost-${sx}` }));
    }
  }
  const plumeGeometry = (count: number, salt: number) => {
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = (hash2(i, c + salt * 7, seed) - 0.5) * 20000;
    return geometry.dynamic({ positions: p, topology: "points" });
  };
  const dustColour = DUST_COLOUR[look.style] ?? [0.78, 0.76, 0.72];
  builder.add(geometry.custom(plumeGeometry(260, 1), {
    name: "plume-dust",
    // WP-25: low ground-hugging tire-slip wisps on GU47 (never a murky grey blob blocking the roadster or speedometer)
    material: material.custom(plumeSpec(row
      ? { color: dustColour, alpha: 0.24, life: [0.28, 0.55], size: [0.14, 0.42], width: 1.65, spread: 0.55, lift: 0.14, trail: 0.88, glow: 0, additive: false }
      : { color: dustColour, alpha: 1, life: [0.9, 1.9], size: [1.4, 6.5], width: 2.0, spread: 2.0, lift: 1.1, trail: 0.85, glow: 0, additive: false }))
  }).runtime({ id: "plume-dust" }));
  builder.add(geometry.custom(plumeGeometry(160, 2), {
    name: "plume-sparks",
    material: material.custom(plumeSpec(SPARK_PLUME))
  }).runtime({ id: "plume-sparks" }));
  const flipbookSparksOn = row !== null && enabled("vfx");
  if (flipbookSparksOn) {
    const sparksAtlas = createFlipbookAtlas("sparks", [255, 206, 112]);
    builder.add(effects.flipbook({
      name: "scrape-sparks",
      texture: sparksAtlas.texture,
      spriteColumns: sparksAtlas.columns,
      spriteRows: sparksAtlas.rows,
      frameRate: 30,
      size: 1.2,
      blend: "additive",
      color: "#ffd28a",
      intensity: 1.35,
      loop: true,
      position: [0, -500, 0]
    }).runtime({ id: "scrape-sparks" }));
  }

  /* ---- 6.3.0: live tarmac & gravel-shoulder drift tire-skidmark ribbon behind the roadster's rear wheels ---- */
  const tireTrails = effects.tireTrails({ maxSegments: 240, width: 0.32, fadeSeconds: 6.0 });
  const tireTrailInit = tireTrails.handle.geometryBuffers();
  builder.add(
    geometry.custom(
      geometry.dynamic({
        positions: tireTrailInit.positions,
        normals: tireTrailInit.normals,
        uvs: tireTrailInit.uvs,
        colors: tireTrailInit.colors,
        indices: tireTrailInit.indices,
        bounds: { min: [-4000, -500, -12000], max: [4000, 1000, 1000] }
      }),
      {
        name: "car-tire-trails",
        material: material.custom(tireTrails.handle.shaderSpec({ treadContrast: 0.56, opacity: 0.88, sunDir: look.sunDir })),
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false
      }
    ).runtime({ id: "car-tire-trails" })
  );

  /* ---- GU47 RH47-12 signature: crosswind spray sheets off the sea-side cliff base (one points draw) ---- */
  const spray = spraySpec(look, width);
  if (spray && enabled("spray")) {
    builder.add(geometry.custom(plumeGeometry(SPRAY_POINTS, 9), { name: "crosswind-spray", material: material.custom(spray), castShadow: false }).runtime({ id: "crosswind-spray" }));
  }

  /* ---- 6.4.2 Soaring coastal seagulls wheeling above sea-cliffs & sapphire breakers (single merged draw) ---- */
  const SEAGULL_COUNT = 20;
  const gullSeeds = look.style === "coast"
    ? Array.from({ length: SEAGULL_COUNT }, (_, i) => ({
        sOff: 38 + i * 22 + hash2(i, 1, seed + 881) * 16,
        latBase: look.seaSide * (width + 8 + hash2(i, 2, seed + 881) * 52),
        alt: 9.5 + hash2(i, 3, seed + 881) * 20,
        radius: 10 + hash2(i, 4, seed + 881) * 16,
        omega: (0.28 + hash2(i, 5, seed + 881) * 0.24) * (i % 2 === 0 ? 1 : -1),
        phase: hash2(i, 6, seed + 881) * Math.PI * 2,
        scale: 1.35 + hash2(i, 7, seed + 881) * 0.55
      }))
    : [];
  const gullUnit = ((): MeshData => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const pushTri = (a: Vec3, b: Vec3, c: Vec3): void => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const base = positions.length / 3;
      for (const p of [a, b, c]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(nx / nl, ny / nl, nz / nl);
        uvs.push(Math.min(1, Math.abs(p[0])), 0);
      }
      indices.push(base, base + 1, base + 2);
    };
    const beak: Vec3 = [0, 0.01, -0.52];
    const chestL: Vec3 = [-0.09, 0.04, -0.14];
    const chestR: Vec3 = [0.09, 0.04, -0.14];
    const hipL: Vec3 = [-0.07, 0.02, 0.16];
    const hipR: Vec3 = [0.07, 0.02, 0.16];
    const tailL: Vec3 = [-0.14, 0.01, 0.44];
    const tailR: Vec3 = [0.14, 0.01, 0.44];
    pushTri(beak, chestL, chestR);
    pushTri(chestL, hipL, chestR);
    pushTri(chestR, hipL, hipR);
    pushTri(hipL, tailL, tailR);
    pushTri(hipL, tailR, hipR);
    for (const s of [-1, 1] as const) {
      const rootF: Vec3 = [s * 0.08, 0.04, -0.14];
      const rootB: Vec3 = [s * 0.07, 0.02, 0.15];
      const elbowF: Vec3 = [s * 0.48, 0.11, -0.20];
      const elbowB: Vec3 = [s * 0.46, 0.08, 0.08];
      const tip: Vec3 = [s * 0.96, 0.03, 0.18];
      if (s > 0) {
        pushTri(rootF, rootB, elbowF);
        pushTri(elbowF, rootB, elbowB);
        pushTri(elbowF, elbowB, tip);
      } else {
        pushTri(rootF, elbowF, rootB);
        pushTri(elbowF, elbowB, rootB);
        pushTri(elbowF, tip, elbowB);
      }
    }
    return { positions, normals, uvs, indices };
  })();
  const gullVertCount = gullUnit.positions.length / 3;
  const gullFlockPos = new Float32Array(gullSeeds.length * gullVertCount * 3);
  const gullFlockNorm = new Float32Array(gullSeeds.length * gullVertCount * 3);
  const gullFlockUv = new Float32Array(gullSeeds.length * gullVertCount * 2);
  const gullFlockIdx = new Uint32Array(gullSeeds.length * gullUnit.indices.length);
  const writeGullFlock = (runS: number, gt: number): void => {
    const span = 440;
    const baseS = Math.floor(runS / span) * span;
    for (let i = 0; i < gullSeeds.length; i++) {
      const g = gullSeeds[i]!;
      let anchorS = baseS + g.sOff;
      if (anchorS < runS - 30) anchorS += span;
      const clampedS = Math.max(0, Math.min(level.length - 10, anchorS));
      const ang = gt * g.omega + g.phase;
      const ox = Math.cos(ang) * g.radius;
      const os = Math.sin(ang) * g.radius * 1.15;
      const bob = Math.sin(gt * 0.85 + g.phase * 1.7) * 1.4;
      const pos = roadPoint(level, Math.max(0, Math.min(level.length - 10, clampedS + os)), g.latBase + ox, g.alt + bob);
      const heading = roadProfile(level, clampedS).heading;
      const yaw = Math.atan2(-Math.sin(ang) * g.omega, Math.cos(ang) * g.omega) - heading;
      const bank = Math.sign(g.omega) * 0.28;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cb = Math.cos(bank), sb = Math.sin(bank);
      const sc = g.scale;
      const vBase = i * gullVertCount;
      for (let v = 0; v < gullVertCount; v++) {
        const lx = gullUnit.positions[v * 3]! * sc;
        const ly = gullUnit.positions[v * 3 + 1]! * sc;
        const lz = gullUnit.positions[v * 3 + 2]! * sc;
        // Bank (Rz) then Yaw (Ry)
        const bx = lx * cb - ly * sb;
        const by = lx * sb + ly * cb;
        const wx = bx * cy + lz * sy;
        const wz = -bx * sy + lz * cy;
        const o3 = (vBase + v) * 3;
        gullFlockPos[o3] = pos[0] + wx;
        gullFlockPos[o3 + 1] = pos[1] + by;
        gullFlockPos[o3 + 2] = pos[2] + wz;
        const nx0 = gullUnit.normals[v * 3]!;
        const ny0 = gullUnit.normals[v * 3 + 1]!;
        const nz0 = gullUnit.normals[v * 3 + 2]!;
        const nbx = nx0 * cb - ny0 * sb;
        const nby = nx0 * sb + ny0 * cb;
        gullFlockNorm[o3] = nbx * cy + nz0 * sy;
        gullFlockNorm[o3 + 1] = nby;
        gullFlockNorm[o3 + 2] = -nbx * sy + nz0 * cy;
      }
    }
  };
  if (gullSeeds.length > 0) {
    for (let i = 0; i < gullSeeds.length; i++) {
      const g = gullSeeds[i]!;
      const vBase = i * gullVertCount;
      for (let v = 0; v < gullVertCount; v++) {
        const o2 = (vBase + v) * 2;
        gullFlockUv[o2] = gullUnit.uvs[v * 2]!;
        gullFlockUv[o2 + 1] = g.phase;
      }
      const iBase = i * gullUnit.indices.length;
      for (let k = 0; k < gullUnit.indices.length; k++) gullFlockIdx[iBase + k] = vBase + gullUnit.indices[k]!;
    }
    writeGullFlock(0, 0);
    builder.add(
      geometry.custom(
        geometry.dynamic({
          positions: gullFlockPos,
          normals: gullFlockNorm,
          uvs: gullFlockUv,
          indices: gullFlockIdx,
          bounds: { min: [-4000, -100, -12000], max: [4000, 400, 1000] }
        }),
        {
          name: "coastal-seagulls",
          material: material.custom(seagullSpec(look)),
          castShadow: false,
          receiveShadow: false,
          frustumCulled: false
        }
      ).runtime({ id: "coastal-seagulls" })
    );
  }

  for (const far of lodFarNodes) builder.add(far);

  return {
    scene: builder,
    level,
    look,
    vehicleCount: defs.length,
    vehicleSlots: slotTotal,
    vehicleGeometries: geometryTotal,
    vehicleMeshes: groupHandles.size + trafficBatches.size + trafficDetailBatches.size + 3 + idolPools.size,
    texturedNodes: idolModelNodes,
    idolGrounding,
    bind(app: AuraApp): WorldRuntime {
      const camCtl = app.camera;
      // Framed mode: the director smooths the road-frame offsets and supplies shake and kicks; the rig only applies fov
      // smoothing and the cut flag (audit C7).
      const chase = cameras.chase({ lag: { fov: 4 } });
      const director = createCameraDirector({ eyeRate: 9, lookRate: 12, fovRate: 4 });
      let camUp: Vec3 = [0, 1, 0];
      const scratch = new Float32Array(16);
      if (!camCtl) throw new Error("saltwind-highway: the app exposes no camera controller");
      const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
      const node = (id: string) => { let h = handles.get(id); if (!h) handles.set(id, h = app.nodes.require(id)); return h; };
      const ventNodes = level.hazards.filter((h) => h.type === "vent").map((h, i) => ({ s: h.s, node: node(`hazard-vent-${i}`), on: true }));
      const parts = playerIds.map((id) => node(id));
      const wheels = wheelSpecs.map((w) => ({ tire: node(w.id), rim: node(w.rimId), rotor: node(w.rotorId), blur: node(w.blurId), offset: w.offset, front: w.front }));
      /* Idol driver: posed every frame from the seated-driving pose (art/driver.ts); hidden until its skeleton is read. */
      const driverNode = heroDriver ? node("car-driver-idol") : null;
      const steeringRim = heroDriver ? node("car-steering-rim") : null;
      const steeringSpoke = heroDriver ? node("car-steering-spoke") : null;
      const seat = driverSeatFrame();
      const driverAnim = createDriverAnimator();
      let driverRig: HumanoidDriver | null = null;
      let driverReady = Promise.resolve();
      if (heroDriver && driverNode) {
        driverNode.setVisible(false);
        driverReady = loadIdolHumanoid(heroDriver.url).then((d) => { driverRig = d; }, (e: unknown) => console.warn("[saltwind] driver skeleton", e));
      }
      let driverSteer = 0;
      let heroBlurLevel = 0;
      const beaconBeam = hasBeaconBeam ? node("headland-beacon-beam") : null;
      const sky = node("sky");
      const roadNode = node("road");
      let centerCalm = 0;
      const cellsNode = cellTransforms.length > 0 ? node("data-cells") : null;
      let lastCellsMask = -1;
      const slope = (s: number): number => Math.sqrt(1 + roadProfile(level, s).dx ** 2);
      const scaleVec: Vec3 = heroSculpted ? [1, 1, 1] : [nativeSize[0] * PLAYER_SCALE, nativeSize[1] * PLAYER_SCALE, nativeSize[2] * PLAYER_SCALE];
      const beams = [-1, 1].map((sx) => node(`beam-${sx}`));
      const boostBeams = row ? [-1, 1].map((sx) => node(`boost-${sx}`)) : [];
      const dust = node("plume-dust"), sparks = node("plume-sparks");
      const scrapeFlipbook = flipbookSparksOn ? node("scrape-sparks") : null;
      scrapeFlipbook?.setVisible(false);
      const blob = row ? node("car-blob") : null;
      const tireTrailsNode = node("car-tire-trails");
      tireTrailsNode.setVisible(false);
      // Sand drifts, ruts, thrown sand and wave bursts (roadside.ts): built on the first frame, on the coast and canyon routes.
      let roadside: Roadside | null | undefined;
      let lastTireTrailRev = -1;
      const syncTireTrailsNode = (): void => {
        const buf = tireTrails.handle.geometryBuffers();
        if (buf.revision === lastTireTrailRev) return;
        lastTireTrailRev = buf.revision;
        tireTrailsNode.updateAttribute?.("position", { array: buf.positions, skipBoundsRefresh: true });
        tireTrailsNode.updateAttribute?.("normal", { array: buf.normals, skipBoundsRefresh: true });
        tireTrailsNode.updateAttribute?.("uv", { array: buf.uvs, skipBoundsRefresh: true });
        tireTrailsNode.updateAttribute?.("color", { array: buf.colors, skipBoundsRefresh: true });
        tireTrailsNode.setVisible(buf.activeSegments > 0);
      };
      const sprayNode = spray && enabled("spray") ? node("crosswind-spray") : null;
      const gullsNode = gullSeeds.length > 0 ? node("coastal-seagulls") : null;
      // RH47-13: the preset pack (re-registered when reduced motion changes; reduced flash follows reduced motion)
      const vfx = row && enabled("vfx") ? app.effects : undefined;
      let fxKinds = registerSaltwindFx(vfx, row);
      let fxFired = 0, fxLast: string | null = null, skidClock = 0;
      let nitroTrail: { stop(o?: { immediate?: boolean }): void } | null = null;
      let tireTrailL: { stop(o?: { immediate?: boolean }): void } | null = null;
      let tireTrailR: { stop(o?: { immediate?: boolean }): void } | null = null;
      const TIRE_SCUFF_TRAIL: AuraTrailOptions = { width: 0.24, life: 0.38, color: "#191c22" };
      const shots = row ? createShotDirector({ seaSide: look.seaSide }) : null;
      let lastShot: ShotFrame | null = null;
      const rushFrame = createGroundRushFrame();
      let reducedMotionOn = false;
      const lean = row ? createBodyLean() : null;
      const impactRig = row ? createImpactRig() : null;
      let hitStopTimeScale = 1;
      let wheelSpin = 0;
      let tyreAngle = 0;
      let rimAngle = 0;
      let steerSmooth = 0;
      let jounceY = 0;
      let jounceVel = 0;
      let impactSparkTimer = 0;
      const gantryLights = gantryPoints ? Array.from({ length: gantryPoints.count }, (_v, k) => node(`gantry-light-${k}`)) : [];
      let gantryGate = -1;
      const gateSigns = row ? level.gates.map((_g, i) => node(`gate-sign-${i}`)) : [];
      const gateFrames = row ? level.gates.flatMap((_g, i) => [node(`gate-post-${i}--1`), node(`gate-post-${i}-1`), node(`gate-bar-${i}`)]) : [];
      let signGate = 0;
      gateSigns.forEach((sign, k) => sign.setVisible(k === 0));
      let dustAmount = 0, sparkAmount = 0;
      for (const part of parts) part.setScale(scaleVec);
      const ws: Vec3 = [heroWheelScale, heroWheelScale, heroWheelScale];
      for (const w of wheels) { w.tire.setScale(ws); w.rim.setScale(ws); w.rotor.setScale(ws); w.blur.setScale(ws); w.blur.setVisible(false); }
      for (const boost of boostBeams) boost.setVisible(false);
      // phase 6 LOD: the near/far split of the scatter and the traffic, rebuilt from the camera position
      const lodNodes = lodScatter.map((set) => ({ set, near: node(set.near), far: node(set.far), mask: new Uint8Array(set.items.length).fill(2) }));
      const lodAt: Vec3 = [Number.NaN, 0, 0];
      const lodStep = (eye: ArrayLike<number>, force = false): void => {
        if (!force && within(eye, lodAt, LOD_STEP_M)) return;
        lodAt[0] = eye[0]!; lodAt[1] = eye[1]!; lodAt[2] = eye[2]!;
        for (const entry of lodNodes) {
          let changed = false;
          entry.set.items.forEach((item, i) => { const m = within(item.p, eye, LOD_NEAR_M) ? 1 : 0; if (entry.mask[i] !== m) { entry.mask[i] = m; changed = true; } });
          if (!changed) continue;
          const near = entry.set.items.filter((_item, i) => entry.mask[i] === 1), far = entry.set.items.filter((_item, i) => entry.mask[i] === 0);
          // an emptied side is hidden rather than given an empty instance list
          entry.near.setVisible(near.length > 0);
          if (near.length) entry.near.setInstances(near.map(scatterTransform));
          entry.far.setVisible(far.length > 0);
          if (far.length) entry.far.setInstances(far.map(scatterTransform));
        }
      };
      // traffic moves on its own, so its split runs every frame (a visibility flip only when a slot crosses LOD_NEAR_M)
      const lodVehicles = (eye: ArrayLike<number>): void => {
        for (const slot of lodSlots) {
          const near = within(slot.at, eye, LOD_NEAR_M);
          if (slot.near === near) continue;
          slot.near = near;
          slot.mesh.setVisibleAt(slot.slot, near);
          slot.far?.mesh.setVisibleAt(slot.far.slot, !near);
        }
      };

      const writeVehicle = (slot: Slot, s: number, l: number, yaw: number): void => {
        const b = slot.box;
        const cx = (b.min[0]! + b.max[0]!) / 2, cy = (b.min[1]! + b.max[1]!) / 2, cz = (b.min[2]! + b.max[2]!) / 2;
        const c = Math.cos(yaw), sn = Math.sin(yaw);
        const lat = cx * c + cz * sn;
        const lon = (cx * sn - cz * c) / slope(s);
        const heading = roadProfile(level, s + lon).heading;
        const centre = roadPoint(level, s + lon, l + lat, cy);
        slot.size[0] = b.max[0]! - b.min[0]!; slot.size[1] = b.max[1]! - b.min[1]!; slot.size[2] = b.max[2]! - b.min[2]!;
        slot.mesh.setMatrixAt(slot.slot, matrixFor(yaw - heading, centre, slot.size, scratch));
        if (slot.far) slot.far.mesh.setMatrixAt(slot.far.slot, scratch);
        if (slot.far || slot.nearOnly) { slot.at[0] = centre[0]; slot.at[1] = centre[1]; slot.at[2] = centre[2]; }
      };
      const idolHandles = [...idolPools.values()].map((pool) => ({ pool, handle: node(pool.id) }));
      const wheelHandles = wheelOverlayIds ? wheelOverlayIds.map((id) => node(id)) : null;
      const wheelMatrices = new Float32Array(wheelSpecs2.length * 16), blurMatrices = new Float32Array(wheelBlurSpecs.length * 16);
      let wheelsDirty = false;
      const wheelScratch: WheelInstance[] = [];
      const writeIdol = (slot: IdolSlot, s: number, l: number, yaw: number, dt = 0): void => {
        const b = slot.box;
        const cx = (b.min[0]! + b.max[0]!) / 2, cz = (b.min[2]! + b.max[2]!) / 2;
        const c = Math.cos(yaw), sn = Math.sin(yaw);
        const lat = cx * c + cz * sn;
        const lon = (cx * sn - cz * c) / slope(s);
        const heading = roadProfile(level, s + lon).heading;
        const base = roadPoint(level, s + lon, l + lat, 0);
        const spec = slot.pool.specs[slot.index]!, size = slot.pool.size;
        spec.position[0] = base[0]; spec.position[1] = base[1] + b.min[1]!; spec.position[2] = base[2];
        spec.rotation[1] = yaw - heading + Math.PI;
        spec.scale[0] = (b.max[0]! - b.min[0]!) / size[0]; spec.scale[1] = (b.max[1]! - b.min[1]!) / size[1]; spec.scale[2] = (b.max[2]! - b.min[2]!) / size[2];
        slot.pool.dirty = true;
        const wheels = slot.wheels;
        if (!wheels) return;
        // roll by the distance driven since the last frame (a reset or teleport of more than 5 m does not spin)
        const ds = Number.isFinite(wheels.lastS) && Math.abs(s - wheels.lastS) < 5 ? s - wheels.lastS : 0;
        wheels.lastS = s;
        const r = wheels.hubs[0]!.r * (spec.scale[1] + spec.scale[2]) / 2;
        const step = reducedMotionOn ? 0 : rollStep(ds, r);
        // tyre and rim share this angle: the tread lugs (finer than the five spokes) set the alias cap
        wheels.angle = (wheels.angle + drawnStep(step, TREAD_PITCH)) % (Math.PI * 200);
        const blurred = dt > 0 && blurAmount(step / dt) > 0.5;
        overlayWheelTransforms(wheels.hubs, spec.position, spec.rotation[1], spec.scale, wheels.angle, wheelScratch);
        for (let k = 0; k < wheelScratch.length; k++) {
          const src = wheelScratch[k]!, dst = wheelSpecs2[wheels.start + k]!, blur = wheelBlurSpecs[wheels.start + k]!;
          dst.position = src.position; dst.rotation = src.rotation; dst.scale = src.scale;
          blur.position = src.position; blur.rotation = src.rotation; blur.scale = blurred ? src.scale : [1e-4, 1e-4, 1e-4];
        }
        wheelsDirty = true;
      };
      const commitIdol = (): void => {
        for (const { pool, handle } of idolHandles) {
          if (!pool.dirty) continue;
          pool.dirty = false;
          handle.setInstances(pool.specs);
        }
        if (wheelHandles && wheelsDirty) {
          wheelsDirty = false;
          writeWheelMatrices(wheelSpecs2, wheelMatrices);
          wheelHandles[0]!.setInstanceMatrices(wheelMatrices, wheelSpecs2.length);
          wheelHandles[1]!.setInstanceMatrices(wheelMatrices, wheelSpecs2.length);
          wheelHandles[2]!.setInstanceMatrices(writeWheelMatrices(wheelBlurSpecs, blurMatrices), wheelBlurSpecs.length);
        }
      };
      const placeLineup = (): void => {
        layout.vehicles.forEach((v, vi) => {
          for (const slot of lineupSlots[vi]!) writeVehicle(slot, v.s, v.l, v.yaw);
          const idolSlot = lineupIdol[vi];
          if (idolSlot) writeIdol(idolSlot, v.s, v.l, v.yaw);
        });
        commitIdol();
      };
      placeLineup();

      const allSlots = [...lineupSlots.flat(), ...trafficSlots.flat()];
      const lodSlots = allSlots.filter((slot) => Boolean(slot.far || slot.nearOnly));
      // Coastal chase rig: frames 100% of the sculpted roadster cleanly above `#dash` (`screenY ~ 55%..79%`) with a crisp
      // coastal sea-side vista (`offCentre = 0.55 * look.seaSide`) and golden-ratio horizon (`screenY ~ 39%`).
      const offCentre = row ? 0.55 * look.seaSide : 0;
      const chaseBack = row ? 7.8 : 8.5, eyeDrop = row ? 0.45 : 0, lookLift = row ? -0.65 : 0;
      return {
        driverReady,
        vehicleInstances: allSlots.length,
        hitStopScale: () => hitStopTimeScale,
        reset: () => {
          placeLineup();
          director.cut();
          chase.reset();
          shots?.play();
          lean?.reset();
          impactRig?.reset();
          hitStopTimeScale = 1;
          jounceY = 0;
          jounceVel = 0;
          impactSparkTimer = 0;
          scrapeFlipbook?.setVisible(false);
          for (const boost of boostBeams) boost.setVisible(false);
          if (tireTrailL) { tireTrailL.stop({ immediate: true }); tireTrailL = null; }
          if (tireTrailR) { tireTrailR.stop({ immediate: true }); tireTrailR = null; }
          tireTrails.handle.clear();
          syncTireTrailsNode();
          roadside?.reset();
          signGate = 0;
          lastCellsMask = -1;
          gateSigns.forEach((sign, k) => sign.setVisible(k === 0));
        },
        startIntro: () => shots?.startIntro(),
        skipIntro: () => shots?.skipIntro(),
        startFinish: () => shots?.startFinish(),
        shot: () => lastShot,
        groundRush: () => rushFrame,
        fx: () => ({ kinds: fxKinds, fired: fxFired, last: fxLast }),
        setReducedMotion: (on: boolean) => {
          reducedMotionOn = on;
          if (on) { impactRig?.reset(); hitStopTimeScale = 1; jounceY = 0; jounceVel = 0; }
          lean?.setReducedMotion(on);
          director.setReducedMotion(on);
          shots?.setReducedMotion(on);
          for (const frame of gateFrames) frame.setUniform?.("gantryPulse", on ? 0.3 : 1);
          fxKinds = registerSaltwindFx(vfx, row, { reducedMotion: on, reducedFlash: on });
          if (row && surfAmount(look) > 0) node("flank-sea").setUniform?.("surfSpeed", surfSpeedFor(on));
          if (sprayNode && row) { sprayNode.setUniform?.("spAmount", sprayAmount(row.spray, { reducedMotion: on })); sprayNode.setUniform?.("spWind", sprayWind(row.spray, on)); }
          if (gullsNode) gullsNode.setUniform?.("flapSpeed", on ? 1.4 : 5.4);
          if (roadside) roadside.reducedMotion = on;
        },
        probeBatchedDraws() {
          const draws = (): number => { app.step(0); return app.diagnostics().drawCalls ?? 0; };
          for (const s of allSlots) { s.mesh.setVisibleAt(s.slot, false); s.far?.mesh.setVisibleAt(s.far.slot, false); }
          const hidden = draws();
          for (const s of allSlots) { s.mesh.setVisibleAt(s.slot, true); s.far?.mesh.setVisibleAt(s.far.slot, false); s.near = null; }
          const visible = draws();
          const features = (app.diagnostics() as unknown as { compiledFeatures?: readonly string[] }).compiledFeatures ?? [];
          return { hidden, visible, delta: visible - hidden, instances: allSlots.length, texturedInstances: 0, batchedGeometries: geometryTotal, geometries: geometryTotal, features: features.map(String) };
        },
        batching: () => ((app.diagnostics() as unknown as Record<string, unknown>)["renderer.batching"] as Record<string, unknown> | undefined) ?? null,
        update(run: Run, dt: number, time: number, aspect: number, events: readonly SimEvent[] = []): void {
          const realDt = Math.min(Math.max(dt, 0), 0.1);
          if (impactRig && !reducedMotionOn) {
            for (const e of events) {
              if (e.type === "closePass") impactRig.trigger({ freezeSeconds: 0.032, trauma: 0.24, fovKickDeg: 4.2 });
              else if (e.type === "nitro") impactRig.trigger({ trauma: 0.2, fovKickDeg: 4.6 });
              else if (e.type === "impact") { impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.46, fovKickDeg: -2.0 }); impactSparkTimer = 0.26; }
              else if (e.type === "land") jounceVel -= 2.4 * (typeof e.strength === "number" ? Math.max(0.35, e.strength) : 0.6);
            }
          }
          const rigStep = impactRig && !reducedMotionOn ? impactRig.step(realDt) : null;
          hitStopTimeScale = rigStep && realDt > 1e-5 ? Math.min(1, rigStep.simDt / realDt) : 1;
          impactSparkTimer = Math.max(0, impactSparkTimer - realDt);
          if (!reducedMotionOn && (Math.abs(jounceY) > 1e-4 || Math.abs(jounceVel) > 1e-4)) {
            jounceVel += (-140 * jounceY - 18 * jounceVel) * realDt;
            jounceY = Math.max(-0.14, Math.min(0.10, jounceY + jounceVel * realDt));
          } else if (reducedMotionOn) {
            jounceY = 0;
            jounceVel = 0;
          }

          const prof = roadProfile(level, run.s);
          const psi = -(prof.heading + run.theta) + run.spin;
          const pitch = run.flip;
          // the car's centre sits half its height along the banked road normal above its contact point (the original rests the
          // car's bottom on the road and rolls it about that point); a world-up lift sank it into the suction banks
          const carBaseP = carCentre(level, run, playerHeight / 2 + (heroSculpted ? 0.01 : 0.03));
          const carP: Vec3 = [carBaseP[0], carBaseP[1] + jounceY, carBaseP[2]];
          const rollAngle = run.roll + prof.bank;
          const body = lean ? lean.step(run, dt) : { roll: 0, pitch: 0 };
          const chassisPitch = pitch + body.pitch;
          const chassisRoll = rollAngle + body.roll;
          const chassisRot = composeChassisEuler(chassisPitch, psi, chassisRoll);
          for (const part of parts) { part.setPosition(carP[0], carP[1], carP[2]); part.setRotation(chassisRot[0], chassisRot[1], chassisRot[2]); }
          let rearContactL: Vec3 | null = null;
          let rearContactR: Vec3 | null = null;
          const roadN = roadNormal(level, run.s);
          if (wheels.length) {
            // True roll = distance / radius; the drawn tyre and rim advance by the true step until it would alias, then by a
            // fixed forward fraction of their feature pitch; the spoke-blur disc fades in above BLUR_RAD_S (art/wheels.ts)
            const heroR = ROADSTER_WHEEL_RADIUS * heroWheelScale;
            const step = reducedMotionOn ? 0 : rollStep(run.v * realDt, heroR);
            wheelSpin = (wheelSpin + step) % (Math.PI * 200);
            tyreAngle = (tyreAngle + drawnStep(step, TREAD_PITCH)) % (Math.PI * 200);
            rimAngle = (rimAngle + drawnStep(step, HERO_RIM_PITCH)) % (Math.PI * 200);
            const steer = steerStep(steerSmooth, run.wheel, realDt);
            steerSmooth = steer.smooth;
            const frontSteerYaw = steer.yaw;
            driverSteer = frontSteerYaw;
            const blurLevel = Math.round(blurAmount(reducedMotionOn ? 0 : run.v / heroR) * (HERO_BLUR_MATERIALS.length));
            // Wheels stay planted on the road (`carBaseP`, without chassis jounce dip) while spinning & steering cleanly via ZYX
            const wheelFrameEuler: Vec3 = [pitch, psi, rollAngle];
            for (const w of wheels) {
              const wPose = computeWheelWorldPose(carBaseP, wheelFrameEuler, w.offset, w.front ? frontSteerYaw : 0, tyreAngle);
              const rPose = computeWheelWorldPose(carBaseP, wheelFrameEuler, w.offset, w.front ? frontSteerYaw : 0, rimAngle);
              if (!w.front) {
                const contact: Vec3 = [
                  wPose.position[0] - roadN[0] * heroR,
                  wPose.position[1] - roadN[1] * heroR,
                  wPose.position[2] - roadN[2] * heroR
                ];
                if (w.offset[0] < 0) rearContactL = contact;
                else rearContactR = contact;
              }
              w.tire.setPosition(wPose.position[0], wPose.position[1], wPose.position[2]);
              w.tire.setRotation(wPose.rotation[0], wPose.rotation[1], wPose.rotation[2]);
              w.rim.setPosition(rPose.position[0], rPose.position[1], rPose.position[2]);
              w.rim.setRotation(rPose.rotation[0], rPose.rotation[1], rPose.rotation[2]);
              w.rotor.setPosition(wPose.position[0], wPose.position[1], wPose.position[2]);
              w.rotor.setRotation(wPose.knuckleRotation[0], wPose.knuckleRotation[1], wPose.knuckleRotation[2]);
              w.blur.setPosition(wPose.position[0], wPose.position[1], wPose.position[2]);
              w.blur.setRotation(wPose.knuckleRotation[0], wPose.knuckleRotation[1], wPose.knuckleRotation[2]);
              if (blurLevel !== heroBlurLevel) {
                w.blur.setVisible(blurLevel > 0);
                if (blurLevel > 0) w.blur.setMaterial(HERO_BLUR_MATERIALS[blurLevel - 1]!);
              }
            }
            heroBlurLevel = blurLevel;
          }
          if (heroDriver && driverNode && steeringRim && steeringSpoke) {
            // chassis attitude (Ry(yaw) Rz(roll) Rx(pitch), as composeChassisEuler) carries the driver and the steering wheel
            const qChassis = rigQuatMul(quaternionFromEulerZYX(0, psi, 0), rigQuatMul(quaternionFromEulerZYX(0, 0, chassisRoll), quaternionFromEulerZYX(chassisPitch, 0, 0)));
            const place = (local: readonly [number, number, number]): Vec3 => { const o = quatRotateVec(qChassis, local); return [carP[0] + o[0], carP[1] + o[1], carP[2] + o[2]]; };
            const turn = steeringWheelAngle(driverSteer);
            // rim: torus axis local Z, tilted so its face looks back-up at the driver, then turned about its own axis
            const qWheel = rigQuatMul(qChassis, rigQuatMul(quaternionFromEulerZYX(-STEERING_WHEEL_TILT, 0, 0), quaternionFromEulerZYX(0, 0, turn)));
            const wheelAt = place(seat.wheelCentre);
            const wheelRot = quaternionToEulerZYX(qWheel);
            steeringRim.setPosition(wheelAt[0], wheelAt[1], wheelAt[2]).setRotation(wheelRot[0], wheelRot[1], wheelRot[2]);
            steeringSpoke.setPosition(wheelAt[0], wheelAt[1], wheelAt[2]).setRotation(wheelRot[0], wheelRot[1], wheelRot[2]);
            if (driverRig) {
              const hip = driverRig.map.hipHeight;
              // top-level node: world = vehicle pose x seat offset x Ry(pi), at the rig's sceneScale (never parented to car-body)
              const dw = driverWorldTransform(carP, { yaw: psi, pitch: chassisPitch, roll: chassisRoll }, hip, heroDriver.scale, seat);
              driverNode.setPosition(dw.position[0], dw.position[1], dw.position[2]).setRotation(dw.rotation[0], dw.rotation[1], dw.rotation[2]).setScale(dw.scale).setVisible(true);
              const racingNow = run.phase === "running";
              const boostingNow = racingNow && (run.boosting || run.nitro > 0);
              const driverKey = !racingNow ? "idle" : boostingNow ? "boost" : "drive";
              // 5.7.2: cross-faded humanoid animator (`createHumanoidAnimator`) resolves through `driverRig.pose(...)`
              driverNode.setAnimationPose?.(driverRig.pose(driverAnim.update(realDt, driverPose({
                steerYaw: driverSteer,
                speed: run.v,
                load: Math.max(-1, Math.min(1, -run.wheel * Math.min(1, run.v / 40))),
                boosting: boostingNow,
                time,
                idle: !racingNow
              }, hip, heroDriver.scale, seat), driverKey, 0.14)) as never);
            }
          }
          if (beaconBeam) beaconBeam.setRotation(0, time * (reducedMotionOn ? 0.12 : 0.42), 0);
          const racing = run.phase === "running" || run.phase === "countdown";
          const rolling = run.phase === "running";
          const burning = rolling && (run.boosting || run.nitro > 0);
          for (const beam of beams) { beam.setPosition(carP[0], carP[1], carP[2]); beam.setRotation(chassisRot[0], chassisRot[1], chassisRot[2]); beam.setVisible(racing); }
          for (const boost of boostBeams) { boost.setPosition(carP[0], carP[1], carP[2]); boost.setRotation(chassisRot[0], chassisRot[1], chassisRot[2]); boost.setVisible(burning); }
          if (rotors) {
            turbineHubs.forEach((hub, ti) => {
              for (let b = 0; b < ROTOR_BLADES; b++) rotors.setMatrixAt(rotorSlots[ti * ROTOR_BLADES + b]!, bladeMatrix(hub, rotorAngle(time, ti, reducedMotionOn) + (b * Math.PI * 2) / ROTOR_BLADES, scratch));
            });
          }
          if (sprayNode) {
            const o = roadPoint(level, run.s, 0, 0), ahead = roadPoint(level, run.s + 1, 0, 0), right = roadPoint(level, run.s, 1, 0);
            sprayNode.setUniform?.("spOrigin", o);
            const ax = ahead[0] - o[0], az = ahead[2] - o[2], al = Math.hypot(ax, az) || 1;
            sprayNode.setUniform?.("spAlong", [ax / al, 0, az / al]);
            sprayNode.setUniform?.("spAcross", [right[0] - o[0], right[1] - o[1], right[2] - o[2]]);
          }
          if (roadside === undefined) {
            const tier = row && look.style !== "skyway" && enabled("roadside") && typeof app.nodes.add === "function" ? pageGroundFxTier((app.diagnostics() as { backend?: string } | undefined)?.backend) : "off";
            roadside = tier === "off" ? null : new Roadside(app.nodes, level, tier, { sand: [look.sand[0] * 1.05, look.sand[1] * 0.93, look.sand[2] * 0.76], sites: waveSites(level, look) });
            if (roadside) roadside.reducedMotion = reducedMotionOn;
          }
          roadside?.update(run, time);
          if (gullsNode) {
            writeGullFlock(run.s, time * (reducedMotionOn ? 0.25 : 1));
            gullsNode.updateAttribute?.("position", { array: gullFlockPos, skipBoundsRefresh: true });
            gullsNode.updateAttribute?.("normal", { array: gullFlockNorm, skipBoundsRefresh: true });
          }
          if (blob) {
            const under = roadPoint(level, run.s, run.l, 0.04);
            const blobRot = composeChassisEuler(0, psi, prof.bank);
            blob.setPosition(under[0], under[1], under[2]);
            blob.setRotation(blobRot[0], blobRot[1], blobRot[2]);
            blob.setUniform?.("blobFade", blobFadeFor(run.h));
          }
          const trailDir: Vec3 = [Math.sin(psi), 0, Math.cos(psi)];
          const rear = roadPoint(level, run.s - 2.1, run.l, run.h + (row ? 0.08 : 0.3));
          // 6.3.0: live tarmac & gravel-shoulder drift tire tracks behind rear wheels.
          tireTrails.handle.step(realDt);
          const onShoulder = Math.abs(run.l) > level.width * 0.84;
          const trailSurface = onShoulder ? "gravel" : "tarmac";
          const rearSlip =
            rolling && run.grounded && run.v > 5
              ? Math.min(1.2, Math.max(Math.abs(run.slip), run.drifting ? 0.86 : 0, onShoulder && run.v > 8 ? 0.6 : 0))
              : 0;
          if (rearSlip >= 0.14) {
            const leftPt = rearContactL ?? roadPoint(level, run.s - 1.35, run.l - 0.85, 0.01);
            const rightPt = rearContactR ?? roadPoint(level, run.s - 1.35, run.l + 0.85, 0.01);
            tireTrails.handle.addSample({
              trackId: "rl",
              x: leftPt[0],
              y: leftPt[1],
              z: leftPt[2],
              normalX: roadN[0],
              normalY: roadN[1],
              normalZ: roadN[2],
              slip: rearSlip,
              speed: run.v,
              surface: trailSurface
            });
            tireTrails.handle.addSample({
              trackId: "rr",
              x: rightPt[0],
              y: rightPt[1],
              z: rightPt[2],
              normalX: roadN[0],
              normalY: roadN[1],
              normalZ: roadN[2],
              slip: rearSlip,
              speed: run.v,
              surface: trailSurface
            });
          } else {
            tireTrails.handle.breakTrack("rl");
            tireTrails.handle.breakTrack("rr");
          }
          syncTireTrailsNode();
          const slipActive = Math.abs(run.slip) > 0.14 || run.drifting || !run.grounded;
          const wantDust = rolling
            ? row
              ? (slipActive ? (run.grounded ? clampUnit((run.v - 10) / 60) * (run.drifting ? 0.72 : 0.35) : 0.22) : 0)
              : (run.grounded ? clampUnit((run.v - 6) / 60) * (run.drifting ? 1.9 : 0.95) : 0.5)
            : 0;
          dustAmount += (wantDust - dustAmount) * Math.min(1, dt * 8);
          dust.setUniform?.("ptPos", rear); dust.setUniform?.("ptBack", trailDir); dust.setUniform?.("ptSpeed", run.v); dust.setUniform?.("ptAmount", dustAmount);
          const scraping = rolling && run.scraping;
          const wantSparks = burning ? 1 : scraping ? 0.9 : impactSparkTimer > 0 ? 0.85 : 0;
          sparkAmount += (wantSparks - sparkAmount) * Math.min(1, dt * 12);
          const wall = roadPoint(level, run.s, run.l + (run.l >= 0 ? 1.1 : -1.1), run.h + 0.35);
          const sparkAt: Vec3 = scraping && !burning ? wall : [rear[0], rear[1] + 0.2, rear[2]];
          sparks.setUniform?.("ptPos", sparkAt); sparks.setUniform?.("ptBack", trailDir); sparks.setUniform?.("ptSpeed", run.v); sparks.setUniform?.("ptAmount", sparkAmount);
          if (scrapeFlipbook) {
            const showFlip = rolling && (scraping || impactSparkTimer > 0);
            scrapeFlipbook.setVisible(showFlip);
            if (showFlip) scrapeFlipbook.setPosition(sparkAt[0], sparkAt[1], sparkAt[2]);
          }
          if (vfx && fxKinds.length) {
            for (const kind of fxForEvents(events)) { vfx.burst(kind, carP); fxFired++; fxLast = kind; }
            skidClock += dt;
            if (rolling && run.drifting && run.grounded && skidClock >= SKID_INTERVAL) {
              skidClock = 0;
              vfx.burst("saltwind-skid", roadPoint(level, run.s - 1.4, run.l, 0.03), { normal: [0, 1, 0] });
              fxFired++; fxLast = "saltwind-skid";
            }
            const nitroOn = rolling && run.nitro > 0;
            if (nitroOn && !nitroTrail && playerIds[0]) nitroTrail = vfx.trail(playerIds[0], NITRO_TRAIL);
            else if (!nitroOn && nitroTrail) { nitroTrail.stop(); nitroTrail = null; }
            const tireScuffOn = heroSculpted && rolling && run.grounded && (run.drifting || Math.abs(run.slip) > 0.16);
            if (tireScuffOn && !tireTrailL) {
              tireTrailL = vfx.trail("car-wheel-rl", TIRE_SCUFF_TRAIL);
              tireTrailR = vfx.trail("car-wheel-rr", TIRE_SCUFF_TRAIL);
            } else if (!tireScuffOn && (tireTrailL || tireTrailR)) {
              tireTrailL?.stop(); tireTrailL = null;
              tireTrailR?.stop(); tireTrailR = null;
            }
          }
          if (cellsNode && run.cells.size !== lastCellsMask) {
            lastCellsMask = run.cells.size;
            const activeCells = cellTransforms.filter((_t, i) => !run.cells.has(i));
            cellsNode.setVisible(activeCells.length > 0);
            if (activeCells.length > 0) cellsNode.setInstances(activeCells);
          }
          if (gateSigns.length && run.nextGate !== signGate) {
            signGate = run.nextGate;
            gateSigns.forEach((sign, k) => sign.setVisible(k === signGate));
          }
          if (gantryLights.length && run.nextGate !== gantryGate) {
            gantryGate = run.nextGate;
            gantryLights.forEach((light, k) => { const p = gantryLightAt(gantryGate, k); light.setPosition(p[0], p[1], p[2]); });
          }
          for (let ci = 0; ci < trafficSlots.length; ci++) {
            const car = run.traffic[ci]!;
            for (const slot of trafficSlots[ci]!) writeVehicle(slot, car.s, car.l, 0);
            const idolSlot = trafficIdol[ci];
            if (idolSlot) writeIdol(idolSlot, car.s, car.l, 0, realDt);
          }
          commitIdol();
          // headlight pool on the road follows the car
          roadNode.setUniform?.("carPos", [carP[0], carP[1], carP[2]]);
          roadNode.setUniform?.("carDir", [-Math.sin(psi), -Math.cos(psi)]);
          if (centerCalm !== centerCalmFor(aspect)) roadNode.setUniform?.("centerCalm", (centerCalm = centerCalmFor(aspect)));
          // chase camera: the arc position follows exactly; lateral offset, height and fov are smoothed on the road frame
          for (const v of ventNodes) { const on = ventActive(run.time, v.s); if (on !== v.on) { v.on = on; v.node.setVisible(on); } }
          const cam = director.step(cameraRun(level, run), events, dt);
          const { eye, look: look2, eyeS, up: roadUp } = chaseWant(level, run, cam, row !== null, { offCentre, eyeDrop, lookLift, chaseBack }, hudSafeFor(aspect, cam.fovKick), run.traffic);
          // the frame rolls with the banked road like the original (camera up eases to the road normal, rate 7/s)
          if (cam.cut) camUp = [roadUp[0], roadUp[1], roadUp[2]];
          else camUp = easeUp(camUp, roadUp, realDt);
          void time;
          // shake offset along the road's lateral axis at the eye (the same axis `roadPoint` uses) and world up
          const dx = roadProfile(level, eyeS).dx, inv = 1 / Math.sqrt(1 + dx * dx);
          const rigRight = rigStep ? rigStep.shakeOffset[0] : 0;
          const rigUp = rigStep ? rigStep.shakeOffset[1] : 0;
          const rigFov = rigStep ? rigStep.fovDeltaDeg : 0;
          const shake: [number, number, number] = [(cam.shakeRight + rigRight) * inv, cam.shakeUp + rigUp, (cam.shakeRight + rigRight) * dx * inv];
          const shot = shots ? shots.step(dt, run, events) : null;
          lastShot = shot;
          if (shot && (shot.eye || shot.orbit) && shot.look) {
            // RH47-16: a shot owns the camera (intro rail, finish trackside or orbit); the chase rig resumes with a cut
            rushFrame.strength = 0;
            const target = roadPoint(level, shot.look.s, shot.look.l, shot.look.h);
            const at = shot.orbit ? orbitEye(carP, shot.orbit) : roadPoint(level, shot.eye!.s, shot.eye!.l, shot.eye!.h);
            sky.setPosition(at[0], at[1], at[2]);
            lodStep(at); lodVehicles(at);
            camUp = [0, 1, 0];
            camCtl.setPose({ position: at, target, up: [0, 1, 0], fov: shot.fov ?? 58 }, { cut: true });
            return;
          }
          const pose = chase.step({ wantEye: [eye[0], eye[1], eye[2]], wantLook: [look2[0], look2[1], look2[2]], fovTarget: (aspect < 1 ? PORTRAIT_FOV : 58) + cam.fovKick + rigFov + (shot?.fovPush ?? 0), cut: cam.cut || (shot?.cut ?? false), shakeOffset: shake }, dt);
          const travelH = -prof.heading;
          groundRushFrame(rushFrame, { eye: pose.eye, look: pose.look, up: camUp, fov: pose.fov, aspect }, [-Math.sin(travelH), 0, -Math.cos(travelH)], carP, cam.eyeH, run.v);
          sky.setPosition(pose.eye[0], pose.eye[1], pose.eye[2]);
          lodStep(pose.eye); lodVehicles(pose.eye);
          camCtl.setPose({ position: pose.eye, target: pose.look, up: camUp, fov: pose.fov }, { cut: pose.cut });
        }
      };
    }
  };
}
