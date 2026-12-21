/**
 * C-22 — CameraRig live API (CONTRACTS.md). Provider: PRD 08. Flag: A3D_QR_CAMERA.
 */

import type { AuraVec3 } from "../agent-api/nodes/types.js";
import type { AuraRuntimeNodeHandle } from "../agent-api/nodes/types/runtime.js";
// GU47 E-H (WP-8): the rail factory below is the real controller rail. Every
// value import of rail.ts is cycle-safe (its contract imports are type-only),
// and the S19 "typical game" fixture never value-imports this module, so the
// rail/Spline tree-shake gate is unaffected.
import { createRailRig } from "../agent-api/camera/rigs/rail.js";

export interface AuraCameraPose { readonly position: AuraVec3; readonly target: AuraVec3; readonly up: AuraVec3; readonly roll: number; readonly fov: number; readonly near: number; readonly far: number; readonly orthographicSize?: number; }
export type AuraEaseName = "linear" | "inQuad" | "outQuad" | "inOutQuad" | "inCubic" | "outCubic" | "inOutCubic" | "outBack" | "outElastic" | "inOutSine" | "outExpo";
export interface AuraCameraSubject {
  readonly position: AuraVec3;
  readonly velocity: AuraVec3;
  readonly forward: AuraVec3;
  readonly bounds: { readonly min: AuraVec3; readonly max: AuraVec3 };
  /**
   * V-6 (additive): model telemetry a rig may prefer over kinematic
   * estimates — bicycle-model subjects publish `lateralG` (bank input) and
   * `vLong` (perSpeed FOV input); rigs fall back to `yawRate·speed` /
   * `|velocity|` when absent.
   */
  readonly telemetry?: { readonly lateralG?: number; readonly vLong?: number };
}
/**
 * The collision queries a camera rig may ask of the scene, supplied to rigs as `ctx.probe`. `sphereCast` sweeps a
 * sphere of the given radius from one point to another and reports whether it hit, the distance to the hit and the
 * node hit; `occluders` lists the nodes between two points. Implement it to give a custom rig its own collision
 * source.
 */
export interface AuraCameraProbe { sphereCast(from: AuraVec3, to: AuraVec3, radius: number): { readonly hit: boolean; readonly distance: number; readonly node?: string }; occluders(from: AuraVec3, to: AuraVec3): readonly string[]; }
export interface AuraCameraRigContext { readonly dt: number; readonly time: number; readonly aspect: number; readonly previous: AuraCameraPose; subject(ref: string | AuraRuntimeNodeHandle): AuraCameraSubject | undefined; readonly probe: AuraCameraProbe; }
export interface AuraCameraRig {
  readonly id: string;
  /**
   * `true` when the rig resamples external state (a tracked subject, pointer,
   * vehicle telemetry) every frame — its output can change without any API
   * call, so the frame driver must keep ticking it. Fixed-pose rigs (static,
   * spec shots without a target) omit this and may idle out once settled.
   */
  readonly continuous?: boolean;
  /**
   * `true` when `update()` returns the same pose on every frame (no clock, subject, pointer or smoothing input): the
   * controller can then tell after the first presented frame that nothing will move, so an idle scene stops at one
   * frame. Omitted means unknown (the controller waits for a second frame to measure motion).
   */
  readonly fixed?: boolean;
  update(ctx: AuraCameraRigContext): AuraCameraPose;
  reset?(pose?: AuraCameraPose): void;
}
export interface AuraCameraLayer { readonly id: string; readonly timeDomain?: "real" | "sim"; apply(pose: AuraCameraPose, ctx: { readonly dt: number; readonly reducedMotion: boolean }): AuraCameraPose; readonly energy?: () => number; }
export interface AuraTraumaLayer extends AuraCameraLayer { add(amount: number): void; configure(o: { maxAngleDeg?: number; maxOffset?: number; frequency?: number; decayPerSecond?: number; maxTrauma?: number }): void; }
export interface AuraPunchLayer extends AuraCameraLayer { trigger(o: { fov?: number; dolly?: number; attack?: number; hold?: number; release?: number }): void; }
export interface AuraFovKickLayer extends AuraCameraLayer { set(channel: string, offsetDeg: number, halflife?: number): void; }
export interface AuraCameraShot { readonly rig: AuraCameraRig; readonly duration: number; readonly blendIn?: number; readonly bars?: boolean; }
export interface AuraCameraSequence { readonly id: string; readonly shots: readonly AuraCameraShot[]; readonly onEnd?: "hold" | "return"; }
export interface AuraCameraSequencePlayback { readonly done: Promise<void>; skip(): void; readonly progress: number; }
/**
 * A record of the camera as it was presented for the current frame, returned by `app.camera.evidence()`: the id of
 * the active rig, the final pose after camera layers, the view-projection matrix, each layer with its current energy,
 * and whether a cut happened during this update. When the camera controller feature is off the record is a fixed one
 * with an empty matrix and no layers.
 */
export interface AuraCameraEvidence { readonly kind: "aura-camera-presented"; readonly rig: string; readonly pose: AuraCameraPose; readonly viewProjection: readonly number[]; readonly layers: readonly { readonly id: string; readonly energy: number }[]; readonly subjectScreenHeightFraction?: number; readonly cutThisFrame: boolean; }
export interface AuraCameraController {
  presented(): AuraCameraPose;
  setPose(p: Partial<AuraCameraPose>, o?: { cut?: boolean }): void;
  setFov(fov: number, o?: { halflife?: number }): void;
  setRoll(roll: number, o?: { halflife?: number }): void;
  use(rig: AuraCameraRig, o?: { blend?: number; ease?: AuraEaseName }): void;
  readonly rig: AuraCameraRig;
  addLayer(l: AuraCameraLayer, order?: number): () => void;
  readonly shake: AuraTraumaLayer; readonly punch: AuraPunchLayer; readonly fovKick: AuraFovKickLayer;
  play(s: AuraCameraSequence): AuraCameraSequencePlayback;
  cut(): void;                      // calls resetTemporalHistory("camera-cut") (C-14)
  evidence(): AuraCameraEvidence;
}
export interface AuraCameraRailOptions { readonly points: readonly AuraVec3[]; readonly lookAt: string | AuraVec3 | readonly AuraVec3[]; readonly fov?: number | readonly number[]; readonly duration: number; readonly ease?: AuraEaseName; readonly loop?: "none" | "loop" | "pingpong"; readonly alpha?: number; }
export interface AuraCameraRigFactories {
  chase(o: Readonly<Record<string, unknown>> & { target: string | AuraRuntimeNodeHandle }): AuraCameraRig;
  flight(o: Readonly<Record<string, unknown>> & { target: string | AuraRuntimeNodeHandle; horizonLock?: number; followPitch?: number }): AuraCameraRig;
  follow2d(o: Readonly<Record<string, unknown>> & { target: string }): AuraCameraRig;
  fighting(o: Readonly<Record<string, unknown>> & { fighters: readonly [string, string] }): AuraCameraRig;
  shoulder(o: Readonly<Record<string, unknown>> & { target: string | AuraRuntimeNodeHandle }): AuraCameraRig;
  orbit(o: Readonly<Record<string, unknown>>): AuraCameraRig;
  topDown(o: Readonly<Record<string, unknown>> & { target?: string; pitchDeg?: number }): AuraCameraRig;
  altitude(o: Readonly<Record<string, unknown>> & { target: string }): AuraCameraRig;
  rail(o: AuraCameraRailOptions): AuraCameraRig;
  static(pose: Partial<AuraCameraPose>): AuraCameraRig;
  fromSpec(spec: unknown /* AuraCameraSpec: index.ts:3163 */): AuraCameraRig;
}
// camera.rigs: AuraCameraRigFactories (rig-specific option interfaces are PRD 08's and are additive); AuraApp.camera: AuraCameraController (via C-38)
// createAuraApp({ camera?: { legacy?: boolean; freezeSpecs?: boolean } }) (PR 0a)

export interface AuraCameraOption { readonly legacy?: boolean; readonly freezeSpecs?: boolean; }

const DEFAULT_POSE: AuraCameraPose = {
  position: [0, 1.6, 5],
  target: [0, 1, 0],
  up: [0, 1, 0],
  roll: 0,
  fov: 50,
  near: 0.1,
  far: 1000
};

/**
 * PR 0a stub factories: `static`, `fromSpec` and `rail` are real; the others
 * return a static rig at the subject's bounds plus the spec offset (with a
 * `capability-degraded` degradation recorded by the host).
 *
 * GU47 E-H (WP-8): `rail({ points, lookAt, duration, ease?, fov? })` returns the
 * controller's arc-length Catmull-Rom rail (`agent-api/camera/rigs/rail.ts`),
 * the same rig `app.camera.rigs.rail` and `camera.rigs.rail` hand out, instead
 * of a static pose at `points[0]` (which also mis-read a `lookAt` track as one
 * point). It keeps the controller's contract: fewer than 2 points throw.
 */
export const stubCameraRigFactories: AuraCameraRigFactories = {
  chase: (o) => staticRig({ target: [0, 0, 0], position: [0, 2, 6] }, `chase:${o.target}`),
  flight: (o) => staticRig({ target: [0, 0, 0], position: [0, 4, 8] }, `flight:${o.target}`),
  follow2d: (o) => staticRig({ target: [0, 0, 0], position: [0, 0, 8] }, `follow2d:${o.target}`),
  fighting: (o) => staticRig({ target: [0, 1, 0], position: [0, 2, 6] }, `fighting:${o.fighters.join(",")}`),
  shoulder: (o) => staticRig({ target: [0, 1, 0], position: [0, 2, 2] }, `shoulder:${o.target}`),
  orbit: (_o) => staticRig({ target: [0, 0, 0], position: [3, 2, 3] }, "orbit"),
  topDown: (o) => staticRig({ target: [0, 0, 0], position: [0, 10, 0.001], up: [0, 0, -1] }, `topDown:${o.target ?? ""}`),
  altitude: (o) => staticRig({ target: [0, 0, 0], position: [0, 6, 6] }, `altitude:${o.target}`),
  rail: (o) => createRailRig(o),
  static: (pose) => staticRig(pose, "static"),
  fromSpec: (spec) => staticRig(spec as Partial<AuraCameraPose>, "fromSpec")
};

function staticRig(pose: Partial<AuraCameraPose>, id: string): AuraCameraRig {
  const full: AuraCameraPose = { ...DEFAULT_POSE, ...pose };
  return {
    id,
    update: () => full,
    reset: () => { /* static rig keeps its authored pose */ }
  };
}

// T0-32: bf1789b0 dropped `resolveCameraFrame` from "." — re-export under C-22
// (camera contract surface) so scaffold's inContracts rule keeps it live.
export { resolveCameraFrame } from "../agent-api/compiler/camera.js";
