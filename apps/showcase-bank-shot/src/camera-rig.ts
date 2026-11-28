/**
 * Bank Shot free camera: a pure, route-local orbit controller for a pool table.
 *
 * The player stands behind the cue ball: the camera heading follows the aim angle
 * (aim-coupled), and a separate look offset lets the player walk round the table
 * without touching the aim. Pitch runs from just above the rail to near overhead,
 * distance is clamped and every channel is damped with the engine's `springDamp`.
 * After a strike the camera opens up over the moving balls, tracks them, and eases
 * back behind the cue ball at the player's pitch and zoom once the table settles.
 *
 * The solved eye never leaves the hall box, never drops below the rail inside the
 * table footprint, and is pulled in front of the hall furniture with
 * `computeCameraClearance` (engine root export). The pendant canopy is flagged for hiding whenever the
 * eye or the sightline comes near it.
 *
 * No DOM, no renderer: `update()` writes into one reused pose object, so the frame
 * loop allocates nothing here. Unit-tested in tests/unit/camera-rig.test.ts.
 *
 * Convention: heading h looks along (cos h, 0, sin h), the same as the cue's aim
 * angle; eye = target - (cos h, 0, sin h) * d cos p + (0, d sin p, 0).
 */
import { computeCameraClearance, type AuraCameraClearanceObstacle, type AuraCameraClearanceResult } from "@aura3d/engine";

/**
 * Exponential half-life damp, the same law as the engine camera kit's `springDamp`
 * (agent-api/camera/Spring.ts), which `@aura3d/engine` does not export publicly.
 */
export function springDamp(x: number, target: number, halflife: number, dt: number): number {
  if (halflife <= 0 || dt <= 0) return dt <= 0 ? x : target;
  return target + (x - target) * Math.pow(2, -dt / halflife);
}

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// ---- hall geometry (scene.ts placements) ----------------------------------------------------
export const FLOOR_Y = -0.79;
export const RAIL_TOP = 0.052;
/** Outer edge of the rail facing boards (scene.ts RAIL_OUTER + facing). */
export const TABLE_OUTER_HALF_X = 1.56;
export const TABLE_OUTER_HALF_Z = 0.96;
/** Keep-out margin round the table body: inside it the eye stays above `TABLE_EYE_MIN_Y`. */
export const TABLE_MARGIN = 0.15;
/** Lowest eye height over the table footprint: just above the rail top. */
export const TABLE_EYE_MIN_Y = RAIL_TOP + 0.05;
/** Hall box the eye stays inside (north wall z = -3, east wall x = 3.9, wall tops at 2.61), already margined. */
export const ROOM_BOX = { minX: -4.6, maxX: 3.9 - 0.4, minY: FLOOR_Y + 0.35, maxY: 2.35, minZ: -3.0 + 0.4, maxZ: 4.0 } as const;
/** Pendant canopy box (scene.ts lamp: 1.72 x 0.5 canopy, underside at y = 1.0, chains at x = +-0.6). */
export const LAMP_BOX = { minX: -0.92, maxX: 0.92, minY: 0.98, maxY: 1.27, minZ: -0.27, maxZ: 0.27 } as const;
export const LAMP_CHAIN_X = 0.6;

/** Hall furniture as clearance obstacles (scene.ts placements; heights from the fitted model sizes). */
export const HALL_OBSTACLES: readonly AuraCameraClearanceObstacle[] = [
  // lounge chair, fitted 0.95 m tall at (3.05, -2.15), turned -0.7 rad
  { shape: "box", x: 3.05, z: -2.15, halfX: 0.5, halfZ: 0.45, yaw: -0.7, minY: FLOOR_Y, maxY: FLOOR_Y + 0.95 },
  // cue rack on the north wall, 1.3 m tall from FLOOR + 0.62
  { shape: "box", x: -2.35, z: -2.84, halfX: 0.42, halfZ: 0.14, minY: FLOOR_Y + 0.6, maxY: FLOOR_Y + 1.95 },
  // bar shelves, bottles and backboard on the east wall
  { shape: "box", x: 3.75, z: -0.2, halfX: 0.17, halfZ: 1.27, minY: FLOOR_Y + 1.15, maxY: FLOOR_Y + 2.55 },
  // scoreboard and wall clock on the north wall
  { shape: "box", x: -0.55, z: -2.9, halfX: 0.82, halfZ: 0.1, minY: FLOOR_Y + 1.5, maxY: FLOOR_Y + 2.2 },
  { shape: "box", x: 1.35, z: -2.9, halfX: 0.3, halfZ: 0.1, minY: FLOOR_Y + 1.55, maxY: FLOOR_Y + 2.15 }
];

// ---- tuning --------------------------------------------------------------------------------------
export const PITCH_MIN_DEG = 7;
export const PITCH_MAX_DEG = 85;
export const DISTANCE_MIN = 0.5;
export interface Framing {
  readonly fov: number;
  readonly defaultDistance: number;
  readonly maxDistance: number;
  readonly defaultPitch: number;
}
/** Landscape vs portrait framing; anything between blends on aspect. */
export const LANDSCAPE_FRAMING: Framing = { fov: 42, defaultDistance: 2.1, maxDistance: 4.3, defaultPitch: 22 };
export const PORTRAIT_FRAMING: Framing = { fov: 60, defaultDistance: 2.5, maxDistance: 4.8, defaultPitch: 30 };
/**
 * When the hall (ceiling, walls) pins the eye closer than the zoom asked for, the FOV widens by the same ratio, up to
 * this, so the frame still shows what the requested distance would (max zoom keeps the whole table in frame).
 */
export const FOV_MAX = 74;
export function framingFor(aspect: number): Framing {
  const k = Math.min(1, Math.max(0, (aspect - 0.6) / (1.35 - 0.6)));
  const mix = (a: number, b: number) => b + (a - b) * k;
  return {
    fov: mix(LANDSCAPE_FRAMING.fov, PORTRAIT_FRAMING.fov),
    defaultDistance: mix(LANDSCAPE_FRAMING.defaultDistance, PORTRAIT_FRAMING.defaultDistance),
    maxDistance: mix(LANDSCAPE_FRAMING.maxDistance, PORTRAIT_FRAMING.maxDistance),
    defaultPitch: mix(LANDSCAPE_FRAMING.defaultPitch, PORTRAIT_FRAMING.defaultPitch)
  };
}
/** Degrees per pixel of drag (the engine orbit rig default). */
export const DRAG_DEG_PER_PX = 0.25;
/** Fine aim multiplier (Alt on desktop, the scrub strip on touch). */
export const FINE_AIM_SCALE = 0.2;
/** Post-shot viewing pose: at least this pitch and distance. */
export const SHOT_PITCH_DEG = 50;
export const SHOT_DISTANCE = 2.6;
/** Ball-in-hand view: at least this pitch. */
export const PLACE_PITCH_DEG = 55;
/** Damping halflives (s). */
export const HALFLIFE = { yawTight: 0.045, yawEase: 0.22, pitch: 0.07, distance: 0.12, target: 0.09, shot: 0.42, back: 0.32, boomOut: 0.25 } as const;
/** Ball centre height: the aim target sits on it. */
export const TARGET_Y = 0.035;

export type CameraPhase = "aim" | "place" | "shot" | "overview";

export interface CameraInputs {
  /** Current cue aim angle (rad). */
  readonly aimAngle: number;
  readonly phase: CameraPhase;
  /** Aim / placement focus on the cloth (cue ball or ghost). */
  readonly focusX: number;
  readonly focusZ: number;
  /** Shot phase: centroid of the moving balls (or the last one). */
  readonly shotX: number;
  readonly shotZ: number;
  readonly aspect: number;
}

export interface CameraPoseOut {
  readonly position: [number, number, number];
  readonly target: [number, number, number];
  fov: number;
  near: number;
}

export interface CameraSnapshot {
  readonly phase: CameraPhase;
  readonly mode: "aim" | "look" | "place" | "shot" | "overview";
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly distance: number;
  readonly lookOffsetDeg: number;
  readonly userPitchDeg: number;
  readonly userDistance: number;
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly clearance: string;
  readonly lampOccluding: boolean;
}

export interface BankCamera {
  /** Vertical part of an aim drag (the horizontal part turns the cue in the caller). */
  pitchBy(dyPx: number): void;
  /** Independent look: walk round the table without touching the aim. */
  lookBy(dxPx: number, dyPx: number): void;
  /** Zoom: distance *= factor (clamped). */
  zoomBy(factor: number): void;
  /** Smoothly put the camera back behind the cue line. */
  recenter(): void;
  /** QA/clipping sweep: set the goals directly (degrees, metres); `snap` jumps there. */
  setGoal(goal: { readonly yawDeg?: number; readonly pitchDeg?: number; readonly distance?: number; readonly snap?: boolean }): void;
  /** One frame: damp toward the goals and solve the cleared pose (written into the reused `pose`). */
  update(dt: number, inputs: CameraInputs): CameraPoseOut;
  readonly pose: CameraPoseOut;
  /** True while the pendant canopy is near the eye or in the sightline. */
  readonly lampOccluding: boolean;
  readonly looking: boolean;
  snapshot(): CameraSnapshot;
}

/** Shortest signed angle a -> b in (-pi, pi]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Largest t in [0, 1] with from + t (to - from) inside the box (from is assumed inside). */
export function clipToBox(from: readonly number[], to: readonly number[], box: typeof ROOM_BOX): number {
  let t = 1;
  const axes: readonly [number, number, number][] = [[0, box.minX, box.maxX], [1, box.minY, box.maxY], [2, box.minZ, box.maxZ]];
  for (const [i, lo, hi] of axes) {
    const a = from[i]!, b = to[i]!, d = b - a;
    if (b > hi && d > 1e-9) t = Math.min(t, (hi - a) / d);
    if (b < lo && d < -1e-9) t = Math.min(t, (lo - a) / d);
  }
  return Math.max(0, t);
}

/** Inside the table keep-out footprint (rail outer edge plus margin)? */
export function overTable(x: number, z: number, margin = TABLE_MARGIN): boolean {
  return Math.abs(x) < TABLE_OUTER_HALF_X + margin && Math.abs(z) < TABLE_OUTER_HALF_Z + margin;
}

/** Distance from a point to an axis-aligned box (0 inside). */
function boxDistance(x: number, y: number, z: number, b: typeof LAMP_BOX): number {
  const dx = Math.max(b.minX - x, 0, x - b.maxX);
  const dy = Math.max(b.minY - y, 0, y - b.maxY);
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.hypot(dx, dy, dz);
}

/** Does the segment a -> b pass through the box grown by `pad`? (slab test) */
export function segmentHitsBox(a: readonly number[], b: readonly number[], box: typeof LAMP_BOX, pad: number): boolean {
  let t0 = 0, t1 = 1;
  const lo = [box.minX - pad, box.minY - pad, box.minZ - pad], hi = [box.maxX + pad, box.maxY + pad, box.maxZ + pad];
  for (let i = 0; i < 3; i += 1) {
    const d = b[i]! - a[i]!;
    if (Math.abs(d) < 1e-9) {
      if (a[i]! < lo[i]! || a[i]! > hi[i]!) return false;
      continue;
    }
    let ta = (lo[i]! - a[i]!) / d, tb = (hi[i]! - a[i]!) / d;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/** Canopy sample points: centre, the eight box corners and the chain hangers. */
const LAMP_SAMPLES: readonly (readonly [number, number, number])[] = (() => {
  const pts: [number, number, number][] = [[0, (LAMP_BOX.minY + LAMP_BOX.maxY) / 2, 0]];
  for (const x of [LAMP_BOX.minX, LAMP_BOX.maxX]) for (const y of [LAMP_BOX.minY, LAMP_BOX.maxY]) for (const z of [LAMP_BOX.minZ, LAMP_BOX.maxZ]) pts.push([x, y, z]);
  for (const x of [-LAMP_CHAIN_X, LAMP_CHAIN_X]) pts.push([x, LAMP_BOX.maxY + 0.3, 0], [x, LAMP_BOX.minY, 0]);
  return pts;
})();
/** A canopy point this close to the lens and inside the view cone fills too much of the frame. */
export const LAMP_NEAR_IN_VIEW = 1.6;

/**
 * Eye or sightline near the pendant canopy or its chains, or the canopy close to the lens and inside the view
 * cone (`fovDeg` is the vertical FOV, `aspect` widens the cone to the frame diagonal).
 */
export function lampOccludes(eye: readonly number[], target: readonly number[], fovDeg = 45, aspect = 16 / 9): boolean {
  if (boxDistance(eye[0]!, eye[1]!, eye[2]!, LAMP_BOX) < 0.4) return true;
  if (segmentHitsBox(eye, target, LAMP_BOX, 0.1)) return true;
  let fx = target[0]! - eye[0]!, fy = target[1]! - eye[1]!, fz = target[2]! - eye[2]!;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  const half = Math.tan((fovDeg * DEG) / 2);
  const cosCone = 1 / Math.sqrt(1 + half * half * (1 + aspect * aspect));
  for (const p of LAMP_SAMPLES) {
    const dx = p[0] - eye[0]!, dy = p[1] - eye[1]!, dz = p[2] - eye[2]!;
    const d = Math.hypot(dx, dy, dz);
    if (d > LAMP_NEAR_IN_VIEW || d < 1e-6) continue;
    if ((dx * fx + dy * fy + dz * fz) / d > cosCone) return true;
  }
  if (eye[1]! > LAMP_BOX.maxY - 0.1) {
    for (const cx of [-LAMP_CHAIN_X, LAMP_CHAIN_X]) if (Math.hypot(eye[0]! - cx, eye[2]!) < 0.35) return true;
  }
  return false;
}

/**
 * Ray from the camera through a normalised device coordinate (-1..1, y up) onto
 * the horizontal plane y = planeY. Returns null when the ray misses (looks up).
 */
export function rayToPlane(
  eye: readonly number[],
  target: readonly number[],
  fovDeg: number,
  aspect: number,
  ndcX: number,
  ndcY: number,
  planeY: number
): { x: number; z: number } | null {
  let fx = target[0]! - eye[0]!, fy = target[1]! - eye[1]!, fz = target[2]! - eye[2]!;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  // right = forward x up(0,1,0); up' = right x forward
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const th = Math.tan((fovDeg * DEG) / 2);
  const dx = fx + rx * ndcX * th * aspect + ux * ndcY * th;
  const dy = fy + uy * ndcY * th;
  const dz = fz + rz * ndcX * th * aspect + uz * ndcY * th;
  if (dy > -1e-6) return null;
  const t = (planeY - eye[1]!) / dy;
  if (t <= 0) return null;
  return { x: eye[0]! + dx * t, z: eye[2]! + dz * t };
}

export function createBankCamera(init: { readonly aimAngle?: number; readonly aspect?: number } = {}): BankCamera {
  const framing0 = framingFor(init.aspect ?? 16 / 9);
  // User-owned goals: the pitch and zoom the player chose (restored after every shot).
  let userPitch = framing0.defaultPitch;
  let userDistanceK = framing0.defaultDistance / framing0.maxDistance;
  let lookOffset = 0;
  let lastAim = init.aimAngle ?? 0;
  // Damped state.
  let yaw = lastAim, pitch = userPitch, distance = framing0.defaultDistance;
  let tx = -0.7, ty = TARGET_Y, tz = 0;
  let yawHalflifeEase = false;
  let boom = 1;
  let lastPhase: CameraPhase = "aim";
  let returning = 0;
  let clearanceMode = "clear";
  let lampNear = false;
  let snapNext = true;
  let maxDistance = framing0.maxDistance;

  const pose: CameraPoseOut = { position: [0, 0, 0], target: [0, 0, 0], fov: framing0.fov, near: 0.03 };
  const desired: [number, number, number] = [0, 0, 0];
  const targetV: [number, number, number] = [0, 0, 0];
  const clearOut: AuraCameraClearanceResult = { position: [0, 0, 0], fraction: 1, distance: 0, mode: "clear", clamped: false, occluder: -1 };

  const rig: BankCamera = {
    pose,
    get lampOccluding() { return lampNear; },
    get looking() { return Math.abs(lookOffset) > 1e-4; },
    pitchBy(dyPx) {
      if (!Number.isFinite(dyPx)) return;
      userPitch = clamp(userPitch + dyPx * DRAG_DEG_PER_PX, PITCH_MIN_DEG, PITCH_MAX_DEG);
    },
    lookBy(dxPx, dyPx) {
      if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return;
      lookOffset = angleDelta(0, lookOffset + dxPx * DRAG_DEG_PER_PX * DEG);
      if (Math.abs(lookOffset) < 1e-4) lookOffset = lookOffset < 0 ? -1e-4 : 1e-4;
      yawHalflifeEase = false;
      rig.pitchBy(dyPx);
    },
    zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      userDistanceK = clamp(userDistanceK * factor, DISTANCE_MIN / maxDistance, 1);
    },
    recenter() {
      if (lookOffset !== 0) yawHalflifeEase = true;
      lookOffset = 0;
    },
    setGoal(goal) {
      if (goal.pitchDeg !== undefined) userPitch = clamp(goal.pitchDeg, PITCH_MIN_DEG, PITCH_MAX_DEG);
      if (goal.distance !== undefined) userDistanceK = clamp(goal.distance / maxDistance, DISTANCE_MIN / maxDistance, 1);
      if (goal.yawDeg !== undefined) lookOffset = angleDelta(lastAim, goal.yawDeg * DEG) || 1e-4;
      if (goal.snap) snapNext = true;
    },
    update(dtRaw, inputs) {
      const dt = Number.isFinite(dtRaw) ? Math.max(0, dtRaw) : 0;
      const framing = framingFor(inputs.aspect > 0 ? inputs.aspect : 16 / 9);
      maxDistance = framing.maxDistance;
      const userDistance = clamp(userDistanceK * maxDistance, DISTANCE_MIN, maxDistance);
      // Any aim change that is not a look (drag, keys, fine strip, autopilot) puts the camera back behind the cue.
      if (Math.abs(angleDelta(lastAim, inputs.aimAngle)) > 1e-7) {
        if (lookOffset !== 0) yawHalflifeEase = true;
        lookOffset = 0;
      }
      lastAim = inputs.aimAngle;
      const phase = inputs.phase;
      if (lastPhase !== phase) {
        // Back from a shot: ease behind the cue ball again (any look offset is dropped).
        if ((lastPhase === "shot" || lastPhase === "overview") && (phase === "aim" || phase === "place")) { returning = 1; yawHalflifeEase = true; lookOffset = 0; }
        lastPhase = phase;
      }

      // Goals per phase.
      let yawGoal = yaw, pitchGoal = userPitch, distGoal = userDistance;
      let gx = inputs.focusX, gz = inputs.focusZ;
      let hl: number = HALFLIFE.target, hlPitch: number = HALFLIFE.pitch, hlDist: number = HALFLIFE.distance;
      if (phase === "aim") {
        yawGoal = inputs.aimAngle + lookOffset;
      } else if (phase === "place") {
        // Ball in hand: a raised whole-table view (the caller passes the table centre as focus), so the pointer ray
        // that places the ghost does not chase a moving camera.
        yawGoal = yaw + angleDelta(yaw, inputs.aimAngle + lookOffset);
        pitchGoal = Math.max(userPitch, PLACE_PITCH_DEG);
        distGoal = Math.min(maxDistance, Math.max(userDistance, SHOT_DISTANCE));
      } else {
        // Shot / overview: open up over the action, keep the heading the player had.
        yawGoal = yaw + angleDelta(yaw, inputs.aimAngle + lookOffset);
        pitchGoal = Math.max(userPitch, SHOT_PITCH_DEG);
        distGoal = Math.min(maxDistance, Math.max(userDistance, SHOT_DISTANCE));
        const k = phase === "overview" ? 0 : 0.65;
        gx = inputs.shotX * k;
        gz = inputs.shotZ * k;
        hl = hlPitch = hlDist = HALFLIFE.shot;
      }
      if (returning > 0) {
        hl = Math.max(hl, HALFLIFE.back); hlPitch = Math.max(hlPitch, HALFLIFE.back); hlDist = Math.max(hlDist, HALFLIFE.back);
      }

      if (snapNext) {
        yaw = yawGoal; pitch = pitchGoal; distance = distGoal; tx = gx; tz = gz; boom = 1; snapNext = false; returning = 0;
      } else {
        const yawErr = angleDelta(yaw, yawGoal);
        if (yawHalflifeEase && Math.abs(yawErr) < 0.02) yawHalflifeEase = false;
        const hlYaw = phase === "shot" || phase === "overview" ? HALFLIFE.shot : yawHalflifeEase || Math.abs(yawErr) > 0.5 ? HALFLIFE.yawEase : HALFLIFE.yawTight;
        yaw = yawGoal - springDamp(yawErr, 0, hlYaw, dt);
        yaw = angleDelta(0, yaw);
        pitch = springDamp(pitch, pitchGoal, hlPitch, dt);
        distance = springDamp(distance, distGoal, hlDist, dt);
        tx = springDamp(tx, gx, hl, dt);
        tz = springDamp(tz, gz, hl, dt);
        if (returning > 0 && Math.abs(tx - gx) + Math.abs(tz - gz) < 0.01 && Math.abs(pitch - pitchGoal) < 0.5) returning = 0;
      }
      ty = TARGET_Y;
      targetV[0] = tx; targetV[1] = ty; targetV[2] = tz;

      // Desired eye.
      const pr = clamp(pitch, PITCH_MIN_DEG, PITCH_MAX_DEG) * DEG;
      const horiz = Math.cos(pr) * distance;
      desired[0] = tx - Math.cos(yaw) * horiz;
      desired[1] = ty + Math.sin(pr) * distance;
      desired[2] = tz - Math.sin(yaw) * horiz;

      // 1) Hall box: pull in along the sightline.
      const tBox = clipToBox(targetV, desired, ROOM_BOX);
      // 2) Furniture: pull in in front of the nearest blocker (snap in, ease out).
      const hit = computeCameraClearance(targetV, desired, HALL_OBSTACLES, { minDistance: DISTANCE_MIN, padding: 0.22, maxFraction: tBox }, clearOut);
      const want = Math.min(tBox, hit.fraction);
      boom = want < boom || dt === 0 ? want : springDamp(boom, want, HALFLIFE.boomOut, dt);
      clearanceMode = want < 0.999 ? (hit.fraction < tBox ? `pull-in:${hit.occluder}` : "room") : "clear";
      let ex = tx + (desired[0] - tx) * boom;
      let ey = ty + (desired[1] - ty) * boom;
      let ez = tz + (desired[2] - tz) * boom;
      // 3) Table: never below the rail over (or right beside) the table body.
      if (overTable(ex, ez) && ey < TABLE_EYE_MIN_Y) ey = TABLE_EYE_MIN_Y;
      // 4) Final hard clamp to the hall box.
      ex = clamp(ex, ROOM_BOX.minX, ROOM_BOX.maxX);
      ey = clamp(ey, ROOM_BOX.minY, ROOM_BOX.maxY);
      ez = clamp(ez, ROOM_BOX.minZ, ROOM_BOX.maxZ);

      pose.position[0] = ex; pose.position[1] = ey; pose.position[2] = ez;
      pose.target[0] = tx; pose.target[1] = ty; pose.target[2] = tz;
      // Pulled in by the hall or the furniture: widen the FOV by the same ratio so the frame keeps the coverage the
      // requested distance would give (capped at FOV_MAX).
      const solved = Math.hypot(ex - tx, ey - ty, ez - tz);
      const coverage = Math.max(1, distance / Math.max(1e-3, solved));
      pose.fov = Math.min(FOV_MAX, (2 * Math.atan(Math.tan((framing.fov * DEG) / 2) * coverage)) / DEG);
      pose.near = clamp(solved * 0.04, 0.02, 0.1);
      lampNear = lampOccludes(pose.position, pose.target, pose.fov, inputs.aspect > 0 ? inputs.aspect : 16 / 9);
      return pose;
    },
    snapshot() {
      const userDistance = clamp(userDistanceK * maxDistance, DISTANCE_MIN, maxDistance);
      const mode = lastPhase === "aim" ? (Math.abs(lookOffset) > 1e-4 ? "look" : "aim") : lastPhase;
      return {
        phase: lastPhase,
        mode,
        yawDeg: yaw / DEG,
        pitchDeg: pitch,
        distance,
        lookOffsetDeg: lookOffset / DEG,
        userPitchDeg: userPitch,
        userDistance,
        eye: [pose.position[0], pose.position[1], pose.position[2]],
        target: [pose.target[0], pose.target[1], pose.target[2]],
        clearance: clearanceMode,
        lampOccluding: lampNear
      };
    }
  };
  return rig;
}
