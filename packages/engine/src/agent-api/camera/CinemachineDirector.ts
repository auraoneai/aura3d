/**
 * Aura3D 6.4.1 — Cinemachine Priority Virtual Camera Director.
 *
 * Implements priority-driven virtual cameras with `FollowBody`, `DollyTrackBody`
 * (Catmull-Rom dolly spline), `FixedBody`, `HardLookAtAim`, critically damped
 * spring smoothing (`Spring.ts`), smooth eased shot blending (`ease.ts`),
 * interrupted-blend continuity, and `AuraCameraRig` adapter compatibility.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

import type { AuraCameraPose, AuraCameraRig, AuraCameraRigContext, AuraEaseName } from "../../contracts/camera.js";
import type { AuraVec3 } from "../nodes/types.js";
import { ease } from "./ease.js";
import { springStepVec3 } from "./Spring.js";

export interface CinemachineSubjectTransform {
  readonly position: AuraVec3;
  readonly velocity?: AuraVec3;
  readonly forward?: AuraVec3;
}

export type CinemachineSubjectResolver = (targetId: string) => CinemachineSubjectTransform | undefined;

export interface FollowBodyConfig {
  readonly kind: "follow";
  readonly target: string | AuraVec3;
  /** World or target-yaw offset from subject (default `[0, 2.2, 6]`). */
  readonly offset?: AuraVec3;
  /** Critically damped spring halflife in seconds (scalar or per-axis, default 0.14). */
  readonly damping?: number | AuraVec3;
  /** `"world"` keeps world offset; `"target-yaw"` rotates offset with target forward yaw (default `"world"`). */
  readonly bindingMode?: "world" | "target-yaw";
}

export interface DollyTrackBodyConfig {
  readonly kind: "dolly";
  /** Ordered spline waypoints (`length >= 2`). */
  readonly waypoints: readonly AuraVec3[];
  /** Close loop from last waypoint back to first (default false). */
  readonly closed?: boolean;
  /** Initial normalized spline position in [0, 1] (default 0). */
  readonly pathPosition?: number;
  /** Normalized progress per second when `autoAdvance` is true (default 0.12). */
  readonly speed?: number;
  /** Advance spline automatically each update (default true). */
  readonly autoAdvance?: boolean;
  /** Critically damped spring halflife in seconds (default 0.1). */
  readonly damping?: number;
}

export interface FixedBodyConfig {
  readonly kind: "fixed";
  readonly position: AuraVec3;
}

export type VirtualCameraBodyConfig = FollowBodyConfig | DollyTrackBodyConfig | FixedBodyConfig;

export interface HardLookAtAimConfig {
  readonly kind: "hardLookAt";
  readonly target: string | AuraVec3;
  /** Offset added to tracked target (default `[0, 0, 0]`). */
  readonly offset?: AuraVec3;
  /** Predictive velocity look-ahead seconds (default 0). */
  readonly lookAheadTime?: number;
  /** Critically damped aim spring halflife in seconds (0 = hard lock, default 0). */
  readonly damping?: number;
}

export interface FixedAimConfig {
  readonly kind: "fixed";
  readonly target: AuraVec3;
}

export type VirtualCameraAimConfig = HardLookAtAimConfig | FixedAimConfig;

export interface AuraVirtualCameraShot {
  readonly id: string;
  /** Priority integer/number; highest enabled shot wins (default 10). */
  readonly priority?: number;
  readonly enabled?: boolean;
  /** Shorthand static eye position when `body` is omitted. */
  readonly position?: AuraVec3;
  /** Shorthand static look target when `aim` is omitted. */
  readonly target?: AuraVec3;
  readonly body?: VirtualCameraBodyConfig;
  readonly aim?: VirtualCameraAimConfig;
  readonly up?: AuraVec3;
  readonly fov?: number;
  readonly near?: number;
  readonly far?: number;
  readonly roll?: number;
  /** Override director's `defaultBlendSeconds` when transitioning into this shot. */
  readonly blendSeconds?: number;
  /** Override director's default easing curve when transitioning into this shot. */
  readonly ease?: AuraEaseName;
}

export interface CinemachineDirectorOptions {
  readonly shots: readonly AuraVirtualCameraShot[];
  /** Default smooth blend duration in seconds when switching shots (default 0.8). */
  readonly defaultBlendSeconds?: number;
  /** Default easing curve for shot blends (default `"inOutCubic"`). */
  readonly ease?: AuraEaseName;
}

export interface CinemachineDirectorUpdateResult {
  readonly pose: AuraCameraPose;
  readonly activeShotId: string;
  readonly previousShotId: string | null;
  readonly blendProgress: number;
  readonly isBlending: boolean;
  readonly cutThisFrame: boolean;
}

interface InternalShotState {
  shot: AuraVirtualCameraShot;
  priority: number;
  enabled: boolean;
  bodyPos: AuraVec3;
  bodyVel: AuraVec3;
  aimPos: AuraVec3;
  aimVel: AuraVec3;
  dollyT: number;
  initialized: boolean;
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function assertVec3(v: AuraVec3, name: string): AuraVec3 {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${name} must be a finite 3-element tuple.`);
  }
  return [v[0], v[1], v[2]];
}

function validateEase(name: AuraEaseName): AuraEaseName {
  if (!Object.prototype.hasOwnProperty.call(ease, name)) {
    throw new RangeError(`CinemachineDirector: unknown ease "${String(name)}".`);
  }
  return name;
}

function validateShot(shot: AuraVirtualCameraShot): void {
  if (!shot || typeof shot.id !== "string" || shot.id.trim().length === 0) {
    throw new RangeError("CinemachineDirector: every shot requires a non-empty string id.");
  }
  if (shot.priority !== undefined) assertFinite(shot.priority, `shot(${shot.id}).priority`);
  if (shot.fov !== undefined) {
    assertFinite(shot.fov, `shot(${shot.id}).fov`);
    if (shot.fov <= 0 || shot.fov >= 180) {
      throw new RangeError(`shot(${shot.id}).fov must be in (0, 180).`);
    }
  }
  if (shot.near !== undefined) {
    assertFinite(shot.near, `shot(${shot.id}).near`);
    if (shot.near <= 0) throw new RangeError(`shot(${shot.id}).near must be positive.`);
  }
  if (shot.far !== undefined) {
    assertFinite(shot.far, `shot(${shot.id}).far`);
    if (shot.far <= (shot.near ?? 0.05)) throw new RangeError(`shot(${shot.id}).far must exceed near.`);
  }
  if (shot.blendSeconds !== undefined) {
    assertFinite(shot.blendSeconds, `shot(${shot.id}).blendSeconds`);
    if (shot.blendSeconds < 0) throw new RangeError(`shot(${shot.id}).blendSeconds must be >= 0.`);
  }
  if (shot.ease !== undefined) validateEase(shot.ease);
  if (shot.body?.kind === "dolly") {
    if (!Array.isArray(shot.body.waypoints) || shot.body.waypoints.length < 2) {
      throw new RangeError(`shot(${shot.id}).body (dolly) requires at least 2 waypoints.`);
    }
    for (let i = 0; i < shot.body.waypoints.length; i += 1) {
      assertVec3(shot.body.waypoints[i]!, `shot(${shot.id}).body.waypoints[${i}]`);
    }
  }
}

/** Evaluates a uniform Catmull-Rom spline along `waypoints` at normalized parameter `t in [0, 1]`. */
export function evaluateDollySpline(
  waypoints: readonly AuraVec3[],
  t: number,
  closed = false
): AuraVec3 {
  if (waypoints.length < 2) {
    throw new RangeError("evaluateDollySpline requires at least 2 waypoints.");
  }
  assertFinite(t, "t");
  const n = waypoints.length;
  const clamped = closed ? ((t % 1) + 1) % 1 : Math.max(0, Math.min(1, t));
  const segCount = closed ? n : n - 1;
  const scaled = clamped * segCount;
  const seg = Math.min(segCount - 1, Math.floor(scaled));
  const u = scaled - seg;

  const at = (i: number): AuraVec3 => {
    if (closed) return waypoints[((i % n) + n) % n]!;
    return waypoints[Math.max(0, Math.min(n - 1, i))]!;
  };

  const p0 = at(seg - 1);
  const p1 = at(seg);
  const p2 = at(seg + 1);
  const p3 = at(seg + 2);
  const u2 = u * u;
  const u3 = u2 * u;

  const catmull = (a: number, b: number, c: number, d: number): number =>
    0.5 * (
      2 * b +
      (-a + c) * u +
      (2 * a - 5 * b + 4 * c - d) * u2 +
      (-a + 3 * b - 3 * c + d) * u3
    );

  return [
    catmull(p0[0], p1[0], p2[0], p3[0]),
    catmull(p0[1], p1[1], p2[1], p3[1]),
    catmull(p0[2], p1[2], p2[2], p3[2])
  ];
}

function resolveTarget(
  target: string | AuraVec3,
  resolver: CinemachineSubjectResolver | undefined,
  fallback: AuraVec3
): CinemachineSubjectTransform {
  if (typeof target === "string") {
    const found = resolver?.(target);
    if (found) return found;
    return { position: fallback };
  }
  return { position: target };
}

function rotateOffsetByYaw(offset: AuraVec3, forward?: AuraVec3): AuraVec3 {
  if (!forward) return offset;
  const len = Math.hypot(forward[0], forward[2]);
  if (len <= 1e-6) return offset;
  const sinY = forward[0] / len;
  const cosY = forward[2] / len;
  return [
    offset[0] * cosY + offset[2] * sinY,
    offset[1],
    -offset[0] * sinY + offset[2] * cosY
  ];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: AuraVec3, b: AuraVec3, t: number): AuraVec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function lerpPose(a: AuraCameraPose, b: AuraCameraPose, t: number): AuraCameraPose {
  const upRaw = lerpVec3(a.up, b.up, t);
  const uLen = Math.hypot(upRaw[0], upRaw[1], upRaw[2]) || 1;
  return {
    position: lerpVec3(a.position, b.position, t),
    target: lerpVec3(a.target, b.target, t),
    up: [upRaw[0] / uLen, upRaw[1] / uLen, upRaw[2] / uLen],
    roll: lerp(a.roll, b.roll, t),
    fov: lerp(a.fov, b.fov, t),
    near: lerp(a.near, b.near, t),
    far: lerp(a.far, b.far, t)
  };
}

export class CinemachineDirector {
  private readonly shots = new Map<string, InternalShotState>();
  private readonly defaultBlendSeconds: number;
  private readonly defaultEase: AuraEaseName;
  private activeShotId: string | null = null;
  private previousShotId: string | null = null;
  private blendStartPose: AuraCameraPose | null = null;
  private blendElapsed = 0;
  private blendDuration = 0;
  private blendEase: AuraEaseName;
  private currentPose: AuraCameraPose = {
    position: [0, 1.8, 5],
    target: [0, 1, 0],
    up: [0, 1, 0],
    roll: 0,
    fov: 45,
    near: 0.05,
    far: 200
  };
  private pendingCut = false;

  constructor(options: CinemachineDirectorOptions) {
    if (!options || !Array.isArray(options.shots) || options.shots.length === 0) {
      throw new RangeError("CinemachineDirector requires at least one virtual camera shot.");
    }
    const defaultBlend = options.defaultBlendSeconds ?? 0.8;
    assertFinite(defaultBlend, "defaultBlendSeconds");
    if (defaultBlend < 0) throw new RangeError("CinemachineDirector: defaultBlendSeconds must be >= 0.");
    const defaultEase = validateEase(options.ease ?? "inOutCubic");

    this.defaultBlendSeconds = defaultBlend;
    this.defaultEase = defaultEase;
    this.blendEase = defaultEase;

    for (const s of options.shots) {
      this.addShot(s);
    }
    const winner = this.selectHighestPriorityShot();
    if (winner) {
      this.activeShotId = winner.shot.id;
      this.currentPose = this.evaluateShotPose(winner, 0, undefined);
    }
  }

  addShot(shot: AuraVirtualCameraShot): void {
    validateShot(shot);
    const body = shot.body;
    const initPos: AuraVec3 =
      body?.kind === "fixed"
        ? body.position
        : body?.kind === "dolly"
          ? evaluateDollySpline(body.waypoints, body.pathPosition ?? 0, body.closed ?? false)
          : shot.position ?? [0, 1.8, 5];
    const initAim: AuraVec3 =
      shot.aim?.kind === "fixed"
        ? shot.aim.target
        : shot.target ?? [0, 1, 0];

    this.shots.set(shot.id, {
      shot,
      priority: shot.priority ?? 10,
      enabled: shot.enabled ?? true,
      bodyPos: [...initPos],
      bodyVel: [0, 0, 0],
      aimPos: [...initAim],
      aimVel: [0, 0, 0],
      dollyT: body?.kind === "dolly" ? (body.pathPosition ?? 0) : 0,
      initialized: false
    });
  }

  removeShot(id: string): boolean {
    const removed = this.shots.delete(id);
    if (removed && this.activeShotId === id) {
      const next = this.selectHighestPriorityShot();
      this.activeShotId = next ? next.shot.id : null;
    }
    return removed;
  }

  setPriority(id: string, priority: number): void {
    assertFinite(priority, "priority");
    const entry = this.shots.get(id);
    if (!entry) throw new RangeError(`CinemachineDirector.setPriority: unknown shot "${id}".`);
    entry.priority = priority;
  }

  setEnabled(id: string, enabled: boolean): void {
    const entry = this.shots.get(id);
    if (!entry) throw new RangeError(`CinemachineDirector.setEnabled: unknown shot "${id}".`);
    entry.enabled = Boolean(enabled);
  }

  setDollyPosition(id: string, pathPosition: number): void {
    assertFinite(pathPosition, "pathPosition");
    const entry = this.shots.get(id);
    if (!entry) throw new RangeError(`CinemachineDirector.setDollyPosition: unknown shot "${id}".`);
    entry.dollyT = pathPosition;
  }

  /** Raises shot `id` above all peers and initiates a smooth eased transition. */
  activateShot(id: string, options?: { readonly blendSeconds?: number; readonly ease?: AuraEaseName }): void {
    const entry = this.shots.get(id);
    if (!entry) throw new RangeError(`CinemachineDirector.activateShot: unknown shot "${id}".`);
    let maxP = entry.priority;
    for (const s of this.shots.values()) {
      if (s.shot.id !== id && s.priority >= maxP) maxP = s.priority + 1;
    }
    entry.priority = maxP;
    entry.enabled = true;
    this.startTransitionTo(entry, options?.blendSeconds, options?.ease);
  }

  /** Instantaneous hard cut to shot `id` with `cutThisFrame = true`. */
  cutToShot(id: string): void {
    this.activateShot(id, { blendSeconds: 0 });
    this.pendingCut = true;
  }

  getActiveShotId(): string {
    return this.activeShotId ?? "";
  }

  getShotIds(): readonly string[] {
    return [...this.shots.keys()];
  }

  private selectHighestPriorityShot(): InternalShotState | null {
    let best: InternalShotState | null = null;
    for (const entry of this.shots.values()) {
      if (!entry.enabled) continue;
      if (!best || entry.priority > best.priority) {
        best = entry;
      }
    }
    return best;
  }

  private startTransitionTo(
    target: InternalShotState,
    overrideBlendSeconds?: number,
    overrideEase?: AuraEaseName
  ): void {
    if (this.activeShotId === target.shot.id) return;
    const dur = overrideBlendSeconds ?? target.shot.blendSeconds ?? this.defaultBlendSeconds;
    assertFinite(dur, "blendSeconds");
    if (dur < 0) throw new RangeError("CinemachineDirector: blendSeconds must be >= 0.");
    const curve = validateEase(overrideEase ?? target.shot.ease ?? this.defaultEase);
    this.previousShotId = this.activeShotId;
    this.activeShotId = target.shot.id;
    this.blendStartPose = { ...this.currentPose };
    this.blendElapsed = 0;
    this.blendDuration = dur;
    this.blendEase = curve;
    if (dur === 0) {
      this.pendingCut = true;
    }
  }

  private evaluateShotPose(
    entry: InternalShotState,
    dt: number,
    resolver: CinemachineSubjectResolver | undefined
  ): AuraCameraPose {
    const { shot } = entry;
    let desiredPos: AuraVec3;
    let bodyDamping: AuraVec3 = [0, 0, 0];

    const body = shot.body;
    if (!body) {
      desiredPos = shot.position ?? [0, 1.8, 5];
    } else if (body.kind === "fixed") {
      desiredPos = body.position;
    } else if (body.kind === "follow") {
      const subj = resolveTarget(body.target, resolver, [0, 0, 0]);
      const baseOffset = body.offset ?? [0, 2.2, 6];
      const offset = body.bindingMode === "target-yaw" ? rotateOffsetByYaw(baseOffset, subj.forward) : baseOffset;
      desiredPos = [
        subj.position[0] + offset[0],
        subj.position[1] + offset[1],
        subj.position[2] + offset[2]
      ];
      const d = body.damping ?? 0.14;
      bodyDamping = typeof d === "number" ? [d, d, d] : d;
    } else {
      if (body.autoAdvance ?? true) {
        const speed = body.speed ?? 0.12;
        entry.dollyT = body.closed
          ? ((entry.dollyT + speed * dt) % 1 + 1) % 1
          : Math.max(0, Math.min(1, entry.dollyT + speed * dt));
      }
      desiredPos = evaluateDollySpline(body.waypoints, entry.dollyT, body.closed ?? false);
      const d = body.damping ?? 0.1;
      bodyDamping = [d, d, d];
    }

    let desiredAim: AuraVec3;
    let aimDamping = 0;
    const aim = shot.aim;
    if (!aim) {
      desiredAim = shot.target ?? [0, 1, 0];
    } else if (aim.kind === "fixed") {
      desiredAim = aim.target;
    } else {
      const subj = resolveTarget(aim.target, resolver, [0, 1, 0]);
      const off = aim.offset ?? [0, 0, 0];
      const lookAhead = aim.lookAheadTime ?? 0;
      const vel = subj.velocity ?? [0, 0, 0];
      desiredAim = [
        subj.position[0] + off[0] + vel[0] * lookAhead,
        subj.position[1] + off[1] + vel[1] * lookAhead,
        subj.position[2] + off[2] + vel[2] * lookAhead
      ];
      aimDamping = aim.damping ?? 0;
    }

    if (!entry.initialized || dt <= 0) {
      entry.bodyPos = [...desiredPos];
      entry.bodyVel = [0, 0, 0];
      entry.aimPos = [...desiredAim];
      entry.aimVel = [0, 0, 0];
      entry.initialized = true;
    } else {
      const sx = springStepVec3(
        [entry.bodyPos[0], 0, 0],
        [entry.bodyVel[0], 0, 0],
        [desiredPos[0], 0, 0],
        bodyDamping[0],
        dt
      );
      const sy = springStepVec3(
        [entry.bodyPos[1], 0, 0],
        [entry.bodyVel[1], 0, 0],
        [desiredPos[1], 0, 0],
        bodyDamping[1],
        dt
      );
      const sz = springStepVec3(
        [entry.bodyPos[2], 0, 0],
        [entry.bodyVel[2], 0, 0],
        [desiredPos[2], 0, 0],
        bodyDamping[2],
        dt
      );
      entry.bodyPos = [sx.x[0], sy.x[0], sz.x[0]];
      entry.bodyVel = [sx.v[0], sy.v[0], sz.v[0]];

      const aimStep = springStepVec3(entry.aimPos, entry.aimVel, desiredAim, aimDamping, dt);
      entry.aimPos = aimStep.x;
      entry.aimVel = aimStep.v;
    }

    return {
      position: [...entry.bodyPos],
      target: [...entry.aimPos],
      up: shot.up ? [...shot.up] : [0, 1, 0],
      roll: shot.roll ?? 0,
      fov: shot.fov ?? 45,
      near: shot.near ?? 0.05,
      far: shot.far ?? 200
    };
  }

  /** Steps priority switching, spring damping, dolly motion, and shot blending by `dt` seconds. */
  update(dt: number, subjectResolver?: CinemachineSubjectResolver): CinemachineDirectorUpdateResult {
    assertFinite(dt, "dt");
    if (dt < 0) throw new RangeError(`CinemachineDirector.update: dt must be >= 0 (got ${dt}).`);

    const winner = this.selectHighestPriorityShot();
    if (!winner) {
      throw new RangeError("CinemachineDirector.update: no enabled shots available.");
    }
    if (winner.shot.id !== this.activeShotId) {
      this.startTransitionTo(winner);
    }

    const targetPose = this.evaluateShotPose(winner, dt, subjectResolver);
    let cutThisFrame = this.pendingCut;
    this.pendingCut = false;

    let blendProgress = 1;
    let isBlending = false;

    if (this.blendStartPose && this.blendDuration > 0 && this.blendElapsed < this.blendDuration) {
      this.blendElapsed = Math.min(this.blendDuration, this.blendElapsed + dt);
      const rawT = this.blendElapsed / this.blendDuration;
      blendProgress = rawT;
      const easedT = ease[this.blendEase](rawT);
      this.currentPose = lerpPose(this.blendStartPose, targetPose, easedT);
      isBlending = rawT < 1;
      if (!isBlending) {
        this.blendStartPose = null;
      }
    } else {
      this.currentPose = targetPose;
      this.blendStartPose = null;
      if (this.blendDuration === 0 && cutThisFrame) {
        blendProgress = 1;
      }
    }

    return {
      pose: this.currentPose,
      activeShotId: winner.shot.id,
      previousShotId: this.previousShotId,
      blendProgress,
      isBlending,
      cutThisFrame
    };
  }

  reset(): void {
    for (const entry of this.shots.values()) {
      entry.initialized = false;
      entry.bodyVel = [0, 0, 0];
      entry.aimVel = [0, 0, 0];
      if (entry.shot.body?.kind === "dolly") {
        entry.dollyT = entry.shot.body.pathPosition ?? 0;
      }
    }
    this.blendStartPose = null;
    this.blendElapsed = 0;
    this.blendDuration = 0;
    this.previousShotId = null;
    this.pendingCut = false;
    const winner = this.selectHighestPriorityShot();
    if (winner) {
      this.activeShotId = winner.shot.id;
      this.currentPose = this.evaluateShotPose(winner, 0, undefined);
    }
  }

  /** Adapts this director to Aura3D's standard `AuraCameraRig` contract for `app.camera.use(...)`. */
  asRig(id = "cinemachine-director"): AuraCameraRig {
    return {
      id,
      continuous: true,
      update: (ctx: AuraCameraRigContext): AuraCameraPose => {
        const res = this.update(ctx.dt, (targetId) => {
          const s = ctx.subject(targetId);
          return s ? { position: s.position, velocity: s.velocity, forward: s.forward } : undefined;
        });
        return res.pose;
      },
      reset: () => this.reset()
    };
  }
}
