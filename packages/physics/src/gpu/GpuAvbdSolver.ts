/**
 * Aura3D 6.4.2 — Parallel Graph-Colored GPU Augmented Vertex Block Descent (GPU AVBD) Solver.
 *
 * Seamlessly upgrades `AvbdStructureSolver` (`packages/physics/src/destruction/AvbdDestruction.ts`)
 * for massively parallel WebGPU compute execution:
 *  - `colorConstraintGraph`: deterministic Welsh-Powell degree-ordered greedy edge coloring
 *    guaranteeing no two constraints in the same color group share a body.
 *  - `colorBodyGraph`: conflict-free vertex coloring over dynamic bodies coupled by active welds
 *    enabling race-free parallel primal 3x3+3x3 Vertex Block Descent dispatches.
 *  - `GPU_AVBD_WGSL`: complete native WGSL compute shader pipeline (warm-start, inertial prediction,
 *    per-color primal VBD 3x3 SPD block solve, per-color dual Lagrange multiplier update, fracture
 *    & velocity derivation).
 *  - `GpuAvbdSolver`: drop-in parity solver. With a WebGPU device attached it steps entirely on
 *    the GPU and reads body/weld state back asynchronously for CPU queries (one frame of latency);
 *    `enableGpuDisplay` additionally packs same-frame instance matrices on the GPU for rendering.
 *    Otherwise it runs the deterministic parallel-colored CPU reference stepping.
 */

import {
  AVBD_MATERIALS,
  AVBD_MATERIAL_NAMES,
  type AvbdBlockSpec,
  type AvbdBodyState,
  type AvbdFractureEvent,
  type AvbdMaterialPreset,
  type AvbdStepStats,
  type AvbdStructureConfig,
  type AvbdWeldSpec,
  type AvbdWeldState,
  type Quat,
  type Vec3
} from "../destruction/AvbdDestruction.js";
import type {
  WebGpuComputeBufferLike,
  WebGpuComputeCommandEncoderLike,
  WebGpuComputeDeviceLike
} from "./NeuralDeformables.js";
import { GpuAvbdDisplay, type GpuDisplayBuffer } from "./GpuDisplay.js";

const GPU_BUFFER_USAGE_STORAGE = 0x0080;
const GPU_BUFFER_USAGE_UNIFORM = 0x0040;
const GPU_BUFFER_USAGE_COPY_DST = 0x0008;
const GPU_BUFFER_USAGE_COPY_SRC = 0x0004;
const GPU_BUFFER_USAGE_MAP_READ = 0x0001;
const GPU_MAP_MODE_READ = 0x0001;
const GPU_SHADER_STAGE_COMPUTE = 0x4;
/** Bytes of one `AvbdParams` uniform block. */
const GPU_AVBD_PARAMS_BYTES = 64;
/** Uniform slot stride; 256 is the WebGPU default `minUniformBufferOffsetAlignment`. */
const GPU_AVBD_PARAMS_SLOT_STRIDE = 256;
const GPU_AVBD_BODY_FLOATS = 40;
const GPU_AVBD_WELD_FLOATS = 28;
const GPU_AVBD_BODY_BYTES = GPU_AVBD_BODY_FLOATS * 4;
const GPU_AVBD_WELD_BYTES = GPU_AVBD_WELD_FLOATS * 4;
/** Adaptive penalty ceiling shared by the CPU reference and the WGSL (`dampingGround.w`). */
const GPU_AVBD_K_MAX = 2e7;
const GPU_AVBD_ENTRY_POINTS = [
  "avbd_warmstart_welds",
  "avbd_predict_bodies",
  "avbd_primal_color_pass",
  "avbd_dual_color_pass",
  "avbd_fracture_and_derive_velocity"
] as const;

interface GpuAvbdStorage {
  readonly bodyCount: number;
  readonly weldCount: number;
  readonly incidentCount: number;
  readonly bodyBytes: number;
  readonly weldBytes: number;
  readonly bodyBuf: WebGpuComputeBufferLike;
  readonly weldBuf: WebGpuComputeBufferLike;
  colorIdxBuf: WebGpuComputeBufferLike;
  colorIdxCapacity: number;
  readonly incidentBuf: WebGpuComputeBufferLike;
  readonly bodyStaging: WebGpuComputeBufferLike;
  readonly weldStaging: WebGpuComputeBufferLike;
  readonly bodyData: Float32Array;
  readonly weldData: Float32Array;
}

interface GpuAvbdResources {
  readonly device: WebGpuComputeDeviceLike;
  readonly bindGroupLayout: unknown;
  readonly pipelines: readonly unknown[];
  storage: GpuAvbdStorage | null;
  paramsBuf: WebGpuComputeBufferLike | null;
  paramsSlotCapacity: number;
  paramsBytes: ArrayBuffer;
  paramsF32: Float32Array;
  paramsU32: Uint32Array;
  slots: {
    readonly primal: readonly { readonly offset: number; readonly count: number }[];
    readonly dual: readonly { readonly offset: number; readonly count: number }[];
    readonly total: number;
  };
  bindGroups: unknown[];
  validateNextSubmit: boolean;
}

function destroyStorage(storage: GpuAvbdStorage): void {
  storage.bodyBuf.destroy?.();
  storage.weldBuf.destroy?.();
  storage.colorIdxBuf.destroy?.();
  storage.incidentBuf.destroy?.();
  storage.bodyStaging.destroy?.();
  storage.weldStaging.destroy?.();
}

function missingGpuAvbdDeviceApis(device: WebGpuComputeDeviceLike | null | undefined): string[] {
  if (!device || typeof device !== "object") return ["a device object"];
  const missing: string[] = [];
  const required = [
    "createShaderModule",
    "createComputePipeline",
    "createBindGroupLayout",
    "createPipelineLayout",
    "createBindGroup",
    "createBuffer",
    "createCommandEncoder"
  ] as const;
  for (const name of required) {
    if (typeof (device as unknown as Record<string, unknown>)[name] !== "function") missing.push(name);
  }
  if (!device.queue || typeof device.queue.writeBuffer !== "function" || typeof device.queue.submit !== "function") {
    missing.push("queue.writeBuffer/queue.submit");
  }
  return missing;
}

function discardErrorScope(device: WebGpuComputeDeviceLike): void {
  try {
    const popped = device.popErrorScope?.();
    if (popped && typeof popped.then === "function") popped.then(() => {}, () => {});
  } catch {
    // The scope stack is already unbalanced; nothing more to do.
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

/* ========================================================================= */
/* 1. Graph Coloring — Constraint Edge Coloring & Primal Body Vertex Coloring*/
/* ========================================================================= */

export interface ConstraintEdge {
  readonly bodyA: number;
  readonly bodyB: number;
}

export interface GraphColoringResult {
  readonly colorCount: number;
  readonly constraintColors: Int32Array;
  readonly colorGroups: readonly (readonly number[])[];
  readonly maxGroupSize: number;
}

export interface BodyColoringResult {
  readonly colorCount: number;
  readonly bodyColors: Int32Array;
  readonly colorGroups: readonly (readonly number[])[];
  readonly maxGroupSize: number;
}

/**
 * Deterministic degree-ordered greedy edge coloring of a body-constraint graph.
 * Guarantees that NO two constraints assigned to the same color group share `bodyA` or `bodyB`,
 * allowing every constraint in a color group to execute in parallel on WebGPU with zero data races.
 */
export function colorConstraintGraph(
  constraints: readonly ConstraintEdge[],
  bodyCount?: number
): GraphColoringResult {
  if (!Array.isArray(constraints)) {
    throw new RangeError("colorConstraintGraph: constraints must be an array.");
  }
  if (bodyCount !== undefined && (!Number.isInteger(bodyCount) || bodyCount < 0)) {
    throw new RangeError(`colorConstraintGraph: bodyCount must be a non-negative integer, received ${String(bodyCount)}.`);
  }

  const m = constraints.length;
  if (m === 0) {
    return {
      colorCount: 0,
      constraintColors: new Int32Array(0),
      colorGroups: [],
      maxGroupSize: 0
    };
  }

  let inferredBodyCount = bodyCount ?? 0;
  for (let i = 0; i < m; i++) {
    const c = constraints[i]!;
    if (!Number.isInteger(c.bodyA) || !Number.isInteger(c.bodyB) || c.bodyA < 0 || c.bodyB < 0) {
      throw new RangeError(`colorConstraintGraph: constraint ${i} has invalid body indices (${c.bodyA}, ${c.bodyB}).`);
    }
    if (c.bodyA === c.bodyB) {
      throw new RangeError(`colorConstraintGraph: constraint ${i} connects body ${c.bodyA} to itself.`);
    }
    if (bodyCount !== undefined && (c.bodyA >= bodyCount || c.bodyB >= bodyCount)) {
      throw new RangeError(
        `colorConstraintGraph: constraint ${i} body indices (${c.bodyA}, ${c.bodyB}) exceed bodyCount ${bodyCount}.`
      );
    }
    if (c.bodyA + 1 > inferredBodyCount) inferredBodyCount = c.bodyA + 1;
    if (c.bodyB + 1 > inferredBodyCount) inferredBodyCount = c.bodyB + 1;
  }

  // Degree per body for Welsh-Powell largest-degree-first ordering
  const degree = new Int32Array(inferredBodyCount);
  for (let i = 0; i < m; i++) {
    const c = constraints[i]!;
    degree[c.bodyA] = degree[c.bodyA]! + 1;
    degree[c.bodyB] = degree[c.bodyB]! + 1;
  }

  const order = new Int32Array(m);
  for (let i = 0; i < m; i++) order[i] = i;
  order.sort((a, b) => {
    const ca = constraints[a]!;
    const cb = constraints[b]!;
    const da = degree[ca.bodyA]! + degree[ca.bodyB]!;
    const db = degree[cb.bodyA]! + degree[cb.bodyB]!;
    return db !== da ? db - da : a - b;
  });

  // Track used colors per body using compact Set<number>
  const bodyUsedColors: Set<number>[] = Array.from({ length: inferredBodyCount }, () => new Set<number>());
  const constraintColors = new Int32Array(m);
  constraintColors.fill(-1);
  const groups: number[][] = [];

  for (let k = 0; k < m; k++) {
    const idx = order[k]!;
    const c = constraints[idx]!;
    const usedA = bodyUsedColors[c.bodyA]!;
    const usedB = bodyUsedColors[c.bodyB]!;

    let color = 0;
    while (usedA.has(color) || usedB.has(color)) {
      color++;
    }
    constraintColors[idx] = color;
    usedA.add(color);
    usedB.add(color);

    while (groups.length <= color) groups.push([]);
    groups[color]!.push(idx);
  }

  // Sort indices inside each group for deterministic dispatch ordering
  let maxGroupSize = 0;
  for (let c = 0; c < groups.length; c++) {
    groups[c]!.sort((a, b) => a - b);
    if (groups[c]!.length > maxGroupSize) maxGroupSize = groups[c]!.length;
  }

  return {
    colorCount: groups.length,
    constraintColors,
    colorGroups: groups,
    maxGroupSize
  };
}

/**
 * Deterministic Welsh-Powell vertex coloring of bodies connected by active constraints so that
 * no two bodies coupled by a constraint belong to the same primal VBD parallel dispatch group.
 */
export function colorBodyGraph(
  bodyCount: number,
  constraints: readonly ConstraintEdge[],
  staticMask?: readonly boolean[]
): BodyColoringResult {
  if (!Number.isInteger(bodyCount) || bodyCount < 0) {
    throw new RangeError(`colorBodyGraph: bodyCount must be a non-negative integer, received ${String(bodyCount)}.`);
  }
  if (bodyCount === 0) {
    return { colorCount: 0, bodyColors: new Int32Array(0), colorGroups: [], maxGroupSize: 0 };
  }

  const adj: number[][] = Array.from({ length: bodyCount }, () => []);
  for (let i = 0; i < constraints.length; i++) {
    const c = constraints[i]!;
    if (c.bodyA < 0 || c.bodyA >= bodyCount || c.bodyB < 0 || c.bodyB >= bodyCount) {
      throw new RangeError(`colorBodyGraph: constraint ${i} body indices (${c.bodyA}, ${c.bodyB}) out of range [0, ${bodyCount}).`);
    }
    if (c.bodyA === c.bodyB) continue;
    adj[c.bodyA]!.push(c.bodyB);
    adj[c.bodyB]!.push(c.bodyA);
  }

  const order: number[] = [];
  for (let i = 0; i < bodyCount; i++) {
    if (staticMask && staticMask[i]) continue;
    order.push(i);
  }
  order.sort((a, b) => {
    const d = adj[b]!.length - adj[a]!.length;
    return d !== 0 ? d : a - b;
  });

  const bodyColors = new Int32Array(bodyCount);
  bodyColors.fill(-1);
  const groups: number[][] = [];
  const neighborColors = new Set<number>();

  for (let k = 0; k < order.length; k++) {
    const b = order[k]!;
    neighborColors.clear();
    const nbrs = adj[b]!;
    for (let j = 0; j < nbrs.length; j++) {
      const nc = bodyColors[nbrs[j]!]!;
      if (nc >= 0) neighborColors.add(nc);
    }
    let color = 0;
    while (neighborColors.has(color)) color++;
    bodyColors[b] = color;
    while (groups.length <= color) groups.push([]);
    groups[color]!.push(b);
  }

  let maxGroupSize = 0;
  for (let c = 0; c < groups.length; c++) {
    groups[c]!.sort((a, b) => a - b);
    if (groups[c]!.length > maxGroupSize) maxGroupSize = groups[c]!.length;
  }

  return {
    colorCount: groups.length,
    bodyColors,
    colorGroups: groups,
    maxGroupSize
  };
}

/* ========================================================================= */
/* 2. Native WebGPU WGSL Parallel Graph-Colored AVBD Compute Shaders         */
/* ========================================================================= */

/**
 * Native WebGPU WGSL compute shader suite for graph-colored Augmented Vertex Block Descent:
 *  - `avbd_warmstart_welds`: decays dual multipliers & penalties by `gamma`
 *  - `avbd_predict_bodies`: symplectic inertial position/quaternion prediction
 *  - `avbd_primal_color_pass`: race-free parallel 3x3 linear + 3x3 angular SPD Vertex Block Descent
 *    for all bodies in the active color slice
 *  - `avbd_dual_color_pass`: race-free parallel Lagrange multiplier & adaptive stiffness update
 *    for all welds in the active constraint color slice
 *  - `avbd_fracture_and_derive_velocity`: structural yield fracture check + velocity derivation
 */
export const GPU_AVBD_WGSL = /* wgsl */ `
struct AvbdParams {
  gravity: vec4<f32>,         // xyz = gravity, w = h (substep dt)
  solverScalars: vec4<f32>,   // x = invH, y = invH2, z = gamma, w = beta
  dampingGround: vec4<f32>,   // x = linDamp, y = angDamp, z = groundY, w = kMax
  counts: vec4<u32>,          // x = bodyCount, y = weldCount, z = colorOffset (finalize: phase), w = colorCount
};

struct GpuAvbdBody {
  posMass: vec4<f32>,         // xyz = pos, w = mass (0 = static)
  rot: vec4<f32>,             // xyzw quaternion
  velInvMass: vec4<f32>,      // xyz = vel, w = invMass
  angVelFric: vec4<f32>,      // xyz = angVel, w = friction
  halfExtents: vec4<f32>,     // xyz = halfExtents, w = incidentStart
  inertiaCount: vec4<f32>,    // xyz = inertiaDiag, w = incidentCount
  prevPos: vec4<f32>,
  prevRot: vec4<f32>,
  inertialPos: vec4<f32>,
  inertialRot: vec4<f32>,
};

struct GpuAvbdWeld {
  bodyIdsFlags: vec4<u32>,    // x = bodyA, y = bodyB, z = broken (0/1), w = color
  localAnchorA: vec4<f32>,    // xyz = anchorA, w = yieldForce
  localAnchorB: vec4<f32>,    // xyz = anchorB, w = yieldTorque
  restRelRot: vec4<f32>,      // xyzw rest relative quaternion
  lambdaLinK: vec4<f32>,      // xyz = lambdaLin, w = kLin
  lambdaAngK: vec4<f32>,      // xyz = lambdaAng, w = kAng
  baseStiffStress: vec4<f32>, // x = baseStiffness, y = lastStressRatio, z = last force, w = last torque
};

@group(0) @binding(0) var<uniform> params: AvbdParams;
@group(0) @binding(1) var<storage, read_write> bodies: array<GpuAvbdBody>;
@group(0) @binding(2) var<storage, read_write> welds: array<GpuAvbdWeld>;
@group(0) @binding(3) var<storage, read> colorIndices: array<u32>;
@group(0) @binding(4) var<storage, read> bodyIncidentWelds: array<u32>;

fn quat_normalize(q: vec4<f32>) -> vec4<f32> {
  let l = length(q);
  if (l > 1e-10) {
    return q / l;
  }
  return vec4<f32>(0.0, 0.0, 0.0, 1.0);
}

fn quat_rotate(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn quat_mul(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(
    a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  );
}

fn quat_integrate(q: vec4<f32>, omega: vec3<f32>, dt: f32) -> vec4<f32> {
  let h = 0.5 * omega * dt;
  let dq = vec4<f32>(
    h.x * q.w + h.y * q.z - h.z * q.y,
    h.y * q.w + h.z * q.x - h.x * q.z,
    h.z * q.w + h.x * q.y - h.y * q.x,
    -(h.x * q.x + h.y * q.y + h.z * q.z)
  );
  return quat_normalize(q + dq);
}

fn quat_angle_error(toQ: vec4<f32>, fromQ: vec4<f32>) -> vec3<f32> {
  let conjFrom = vec4<f32>(-fromQ.xyz, fromQ.w);
  let r = quat_mul(toQ, conjFrom);
  let s = select(2.0, -2.0, r.w < 0.0);
  return r.xyz * s;
}

fn solve_spd_3x3(a00: f32, a01: f32, a02: f32, a11: f32, a12: f32, a22: f32, b: vec3<f32>) -> vec3<f32> {
  let c00 = a11 * a22 - a12 * a12;
  let c01 = a02 * a12 - a01 * a22;
  let c02 = a01 * a12 - a02 * a11;
  let det = a00 * c00 + a01 * c01 + a02 * c02;
  if (abs(det) < 1e-10) {
    return vec3<f32>(
      select(0.0, b.x / a00, a00 > 1e-8),
      select(0.0, b.y / a11, a11 > 1e-8),
      select(0.0, b.z / a22, a22 > 1e-8)
    );
  }
  let c11 = a00 * a22 - a02 * a02;
  let c12 = a01 * a02 - a00 * a12;
  let c22 = a00 * a11 - a01 * a01;
  let invDet = 1.0 / det;
  return vec3<f32>(
    (c00 * b.x + c01 * b.y + c02 * b.z) * invDet,
    (c01 * b.x + c11 * b.y + c12 * b.z) * invDet,
    (c02 * b.x + c12 * b.y + c22 * b.z) * invDet
  );
}

fn box_support_y(rot: vec4<f32>, halfExt: vec3<f32>) -> f32 {
  let r10 = 2.0 * (rot.x * rot.y + rot.z * rot.w);
  let r11 = 1.0 - 2.0 * (rot.x * rot.x + rot.z * rot.z);
  let r12 = 2.0 * (rot.y * rot.z - rot.x * rot.w);
  return abs(r10) * halfExt.x + abs(r11) * halfExt.y + abs(r12) * halfExt.z;
}

@compute @workgroup_size(64)
fn avbd_warmstart_welds(@builtin(global_invocation_id) gid: vec3<u32>) {
  let wIdx = gid.x;
  if (wIdx >= params.counts.y) {
    return;
  }
  var w = welds[wIdx];
  if (w.bodyIdsFlags.z != 0u) {
    return;
  }
  let gamma = params.solverScalars.z;
  let kMax = params.dampingGround.w;
  let baseStiff = w.baseStiffStress.x;
  // Same order as the CPU reference: max(base, min(kMax, k * gamma)).
  w.lambdaLinK = vec4<f32>(w.lambdaLinK.xyz * gamma, max(baseStiff, min(kMax, w.lambdaLinK.w * gamma)));
  w.lambdaAngK = vec4<f32>(w.lambdaAngK.xyz * gamma, max(baseStiff * 0.45, min(kMax, w.lambdaAngK.w * gamma)));
  welds[wIdx] = w;
}

@compute @workgroup_size(64)
fn avbd_predict_bodies(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.counts.x) {
    return;
  }
  var b = bodies[i];
  b.prevPos = b.posMass;
  b.prevRot = b.rot;
  if (b.velInvMass.w <= 0.0) {
    bodies[i] = b;
    return;
  }
  let h = params.gravity.w;
  let predPos = b.posMass.xyz + b.velInvMass.xyz * h + params.gravity.xyz * (h * h);
  let predRot = quat_integrate(b.rot, b.angVelFric.xyz, h);
  b.inertialPos = vec4<f32>(predPos, b.posMass.w);
  b.inertialRot = predRot;
  b.posMass = vec4<f32>(predPos, b.posMass.w);
  b.rot = predRot;
  bodies[i] = b;
}

@compute @workgroup_size(64)
fn avbd_primal_color_pass(@builtin(global_invocation_id) gid: vec3<u32>) {
  let local = gid.x;
  if (local >= params.counts.w) {
    return;
  }
  let i = colorIndices[params.counts.z + local];
  var b = bodies[i];
  if (b.velInvMass.w <= 0.0) {
    return;
  }
  let invH2 = params.solverScalars.y;
  let mInvH2 = b.posMass.w * invH2;

  var h00 = mInvH2; var h01 = 0.0; var h02 = 0.0;
  var h11 = mInvH2; var h12 = 0.0; var h22 = mInvH2;
  var g = mInvH2 * (b.posMass.xyz - b.inertialPos.xyz);

  let aBase = max(b.inertiaCount.xyz, vec3<f32>(1e-4)) * invH2;
  var ah00 = aBase.x; var ah01 = 0.0; var ah02 = 0.0;
  var ah11 = aBase.y; var ah12 = 0.0; var ah22 = aBase.z;
  var ag = aBase * quat_angle_error(b.rot, b.inertialRot);

  let incStart = u32(b.halfExtents.w);
  let incCount = u32(b.inertiaCount.w);
  for (var k: u32 = 0u; k < incCount; k = k + 1u) {
    let wIdx = bodyIncidentWelds[incStart + k];
    let w = welds[wIdx];
    if (w.bodyIdsFlags.z != 0u) {
      continue;
    }
    let bodyA = bodies[w.bodyIdsFlags.x];
    let bodyB = bodies[w.bodyIdsFlags.y];
    let sign = select(-1.0, 1.0, w.bodyIdsFlags.x == i);

    let rA = quat_rotate(bodyA.rot, w.localAnchorA.xyz);
    let rB = quat_rotate(bodyB.rot, w.localAnchorB.xyz);
    let cLin = (bodyA.posMass.xyz + rA) - (bodyB.posMass.xyz + rB);
    var f = w.lambdaLinK.xyz + w.lambdaLinK.w * cLin;
    var kLinEff = w.lambdaLinK.w;
    let fNorm = length(f);
    if (fNorm > w.localAnchorA.w) {
      let s = w.localAnchorA.w / fNorm;
      f = f * s;
      kLinEff = kLinEff * s;
    }
    g = g + sign * f;
    h00 = h00 + kLinEff; h11 = h11 + kLinEff; h22 = h22 + kLinEff;

    let r = select(rB, rA, sign > 0.0);
    ag = ag + cross(r, sign * f);
    let r2 = dot(r, r);
    ah00 = ah00 + kLinEff * (r2 - r.x * r.x);
    ah01 = ah01 - kLinEff * (r.x * r.y);
    ah02 = ah02 - kLinEff * (r.x * r.z);
    ah11 = ah11 + kLinEff * (r2 - r.y * r.y);
    ah12 = ah12 - kLinEff * (r.y * r.z);
    ah22 = ah22 + kLinEff * (r2 - r.z * r.z);

    let targetQ = quat_mul(bodyA.rot, w.restRelRot);
    let cAng = quat_angle_error(targetQ, bodyB.rot);
    var tq = w.lambdaAngK.xyz + w.lambdaAngK.w * cAng;
    var kAngEff = w.lambdaAngK.w;
    let tNorm = length(tq);
    if (tNorm > w.localAnchorB.w) {
      let s = w.localAnchorB.w / tNorm;
      tq = tq * s;
      kAngEff = kAngEff * s;
    }
    ag = ag + sign * tq;
    ah00 = ah00 + kAngEff; ah11 = ah11 + kAngEff; ah22 = ah22 + kAngEff;
  }

  // Ground plane contact + friction
  let supportY = box_support_y(b.rot, b.halfExtents.xyz);
  let pen = params.dampingGround.z - (b.posMass.y - supportY);
  if (pen > 0.0) {
    let kGround = mInvH2 * 10.0;
    g.y = g.y - kGround * pen;
    h11 = h11 + kGround;
    let kFric = min(kGround * b.angVelFric.w, mInvH2 * 4.0);
    g.x = g.x + kFric * (b.posMass.x - b.prevPos.x);
    g.z = g.z + kFric * (b.posMass.z - b.prevPos.z);
    h00 = h00 + kFric; h22 = h22 + kFric;
  }

  // Non-welded debris AABB separation (axis-aligned half extents, minimum-overlap axis)
  let kCol = mInvH2 * 4.0;
  for (var j: u32 = 0u; j < params.counts.x; j = j + 1u) {
    if (j == i) {
      continue;
    }
    let oPos = bodies[j].posMass.xyz;
    let oHalf = bodies[j].halfExtents.xyz;
    let ox = b.halfExtents.x + oHalf.x - abs(b.posMass.x - oPos.x);
    let oy = b.halfExtents.y + oHalf.y - abs(b.posMass.y - oPos.y);
    let oz = b.halfExtents.z + oHalf.z - abs(b.posMass.z - oPos.z);
    if (ox <= 0.0 || oy <= 0.0 || oz <= 0.0) {
      continue;
    }
    var welded = false;
    for (var k: u32 = 0u; k < incCount; k = k + 1u) {
      let ww = welds[bodyIncidentWelds[incStart + k]].bodyIdsFlags;
      if (ww.z == 0u && (ww.x == j || ww.y == j)) {
        welded = true;
        break;
      }
    }
    if (welded) {
      continue;
    }
    if (oy <= ox && oy <= oz) {
      let dir = select(-1.0, 1.0, b.posMass.y - oPos.y >= 0.0);
      g.y = g.y - kCol * oy * dir;
      h11 = h11 + kCol;
    } else if (ox <= oz) {
      let dir = select(-1.0, 1.0, b.posMass.x - oPos.x >= 0.0);
      g.x = g.x - kCol * ox * dir;
      h00 = h00 + kCol;
    } else {
      let dir = select(-1.0, 1.0, b.posMass.z - oPos.z >= 0.0);
      g.z = g.z - kCol * oz * dir;
      h22 = h22 + kCol;
    }
  }

  var dx = solve_spd_3x3(h00, h01, h02, h11, h12, h22, -g);
  let dLen = length(dx);
  if (dLen > 0.35) {
    dx = dx * (0.35 / dLen);
  }
  b.posMass = vec4<f32>(b.posMass.xyz + dx, b.posMass.w);

  var da = solve_spd_3x3(ah00, ah01, ah02, ah11, ah12, ah22, -ag);
  let aLen = length(da);
  if (aLen > 0.45) {
    da = da * (0.45 / aLen);
  }
  b.rot = quat_integrate(b.rot, da, 1.0);
  bodies[i] = b;
}

@compute @workgroup_size(64)
fn avbd_dual_color_pass(@builtin(global_invocation_id) gid: vec3<u32>) {
  let local = gid.x;
  if (local >= params.counts.w) {
    return;
  }
  let wIdx = colorIndices[params.counts.z + local];
  var w = welds[wIdx];
  if (w.bodyIdsFlags.z != 0u) {
    return;
  }
  let bodyA = bodies[w.bodyIdsFlags.x];
  let bodyB = bodies[w.bodyIdsFlags.y];
  let rA = quat_rotate(bodyA.rot, w.localAnchorA.xyz);
  let rB = quat_rotate(bodyB.rot, w.localAnchorB.xyz);
  let cLin = (bodyA.posMass.xyz + rA) - (bodyB.posMass.xyz + rB);

  var lamL = w.lambdaLinK.xyz + w.lambdaLinK.w * cLin;
  var kLin = w.lambdaLinK.w;
  let fMag = length(lamL);
  if (fMag > w.localAnchorA.w) {
    lamL = lamL * (w.localAnchorA.w / fMag);
  } else {
    kLin = min(params.dampingGround.w, kLin + params.solverScalars.w * length(cLin));
  }
  w.lambdaLinK = vec4<f32>(lamL, kLin);

  let targetQ = quat_mul(bodyA.rot, w.restRelRot);
  let cAng = quat_angle_error(targetQ, bodyB.rot);
  var lamA = w.lambdaAngK.xyz + w.lambdaAngK.w * cAng;
  var kAng = w.lambdaAngK.w;
  let tMag = length(lamA);
  if (tMag > w.localAnchorB.w) {
    lamA = lamA * (w.localAnchorB.w / tMag);
  } else {
    kAng = min(params.dampingGround.w, kAng + params.solverScalars.w * 0.5 * length(cAng));
  }
  w.lambdaAngK = vec4<f32>(lamA, kAng);
  welds[wIdx] = w;
}

// Dispatched twice per substep: counts.z == 0 runs the weld fracture check, counts.z == 1 the
// body velocity derivation. Splitting the phases keeps the CPU ordering (fracture reads body
// poses before the ground clamp moves them) without a cross-invocation race.
@compute @workgroup_size(64)
fn avbd_fracture_and_derive_velocity(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let phase = params.counts.z;
  if (phase == 0u && i < params.counts.y) {
    var w = welds[i];
    if (w.bodyIdsFlags.z == 0u) {
      let bodyA = bodies[w.bodyIdsFlags.x];
      let bodyB = bodies[w.bodyIdsFlags.y];
      let rA = quat_rotate(bodyA.rot, w.localAnchorA.xyz);
      let rB = quat_rotate(bodyB.rot, w.localAnchorB.xyz);
      let cLin = (bodyA.posMass.xyz + rA) - (bodyB.posMass.xyz + rB);
      let forceMag = length(w.lambdaLinK.xyz + w.lambdaLinK.w * cLin);
      let targetQ = quat_mul(bodyA.rot, w.restRelRot);
      let cAng = quat_angle_error(targetQ, bodyB.rot);
      let torqueMag = length(w.lambdaAngK.xyz + w.lambdaAngK.w * cAng);
      let stressRatio = forceMag / w.localAnchorA.w + torqueMag / w.localAnchorB.w;
      w.baseStiffStress = vec4<f32>(w.baseStiffStress.x, stressRatio, forceMag, torqueMag);
      if (stressRatio >= 1.0) {
        w.bodyIdsFlags.z = 1u;
      }
      welds[i] = w;
    }
  }

  if (phase == 1u && i < params.counts.x) {
    var b = bodies[i];
    if (b.velInvMass.w > 0.0) {
      let supportY = box_support_y(b.rot, b.halfExtents.xyz);
      if (b.posMass.y - supportY < params.dampingGround.z) {
        b.posMass.y = params.dampingGround.z + supportY;
      }
      let invH = params.solverScalars.x;
      b.velInvMass = vec4<f32>((b.posMass.xyz - b.prevPos.xyz) * invH * params.dampingGround.x, b.velInvMass.w);
      let angDelta = quat_angle_error(b.rot, b.prevRot);
      b.angVelFric = vec4<f32>(angDelta * invH * params.dampingGround.y, b.angVelFric.w);
      bodies[i] = b;
    }
  }
}
`;

/* ========================================================================= */
/* 3. Math Helpers (Parity with AvbdDestruction.ts, Zero Allocations)        */
/* ========================================================================= */

function normalizeQuatInPlace(q: [number, number, number, number]): void {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len > 1e-10) {
    const inv = 1 / len;
    q[0] *= inv; q[1] *= inv; q[2] *= inv; q[3] *= inv;
  } else {
    q[0] = 0; q[1] = 0; q[2] = 0; q[3] = 1;
  }
}

function quatRotateVec(q: Quat, v: Vec3, out: [number, number, number]): void {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function quatInvRotateVec(q: Quat, v: Vec3, out: [number, number, number]): void {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function quatMul(a: Quat, b: Quat, out: [number, number, number, number]): void {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
}

function quatConj(q: Quat, out: [number, number, number, number]): void {
  out[0] = -q[0]; out[1] = -q[1]; out[2] = -q[2]; out[3] = q[3];
}

function integrateQuat(q: Quat, omega: Vec3, dt: number, out: [number, number, number, number]): void {
  const hx = 0.5 * omega[0] * dt;
  const hy = 0.5 * omega[1] * dt;
  const hz = 0.5 * omega[2] * dt;
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  out[0] = qx + (hx * qw + hy * qz - hz * qy);
  out[1] = qy + (hy * qw + hz * qx - hx * qz);
  out[2] = qz + (hz * qw + hx * qy - hy * qx);
  out[3] = qw - (hx * qx + hy * qy + hz * qz);
  normalizeQuatInPlace(out);
}

function quatAngleError(to: Quat, from: Quat, out: [number, number, number]): void {
  const fx = -from[0], fy = -from[1], fz = -from[2], fw = from[3];
  const tx = to[0], ty = to[1], tz = to[2], tw = to[3];
  const rx = tw * fx + tx * fw + ty * fz - tz * fy;
  const ry = tw * fy - tx * fz + ty * fw + tz * fx;
  const rz = tw * fz + tx * fy - ty * fx + tz * fw;
  const rw = tw * fw - tx * fx - ty * fy - tz * fz;
  const s = rw < 0 ? -2 : 2;
  out[0] = rx * s; out[1] = ry * s; out[2] = rz * s;
}

function solveSpd3x3(
  a00: number, a01: number, a02: number,
  a11: number, a12: number,
  a22: number,
  b0: number, b1: number, b2: number,
  out: [number, number, number]
): void {
  const c00 = a11 * a22 - a12 * a12;
  const c01 = a02 * a12 - a01 * a22;
  const c02 = a01 * a12 - a02 * a11;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    out[0] = a00 > 1e-9 ? b0 / a00 : 0;
    out[1] = a11 > 1e-9 ? b1 / a11 : 0;
    out[2] = a22 > 1e-9 ? b2 / a22 : 0;
    return;
  }
  const c11 = a00 * a22 - a02 * a02;
  const c12 = a01 * a02 - a00 * a12;
  const c22 = a00 * a11 - a01 * a01;
  const invDet = 1 / det;
  out[0] = (c00 * b0 + c01 * b1 + c02 * b2) * invDet;
  out[1] = (c01 * b0 + c11 * b1 + c12 * b2) * invDet;
  out[2] = (c02 * b0 + c12 * b1 + c22 * b2) * invDet;
}

function boxSupportY(rot: Quat, half: Vec3): number {
  const x = rot[0], y = rot[1], z = rot[2], w = rot[3];
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  return Math.abs(r10) * half[0] + Math.abs(r11) * half[1] + Math.abs(r12) * half[2];
}

/* ========================================================================= */
/* 4. GpuAvbdSolver — Parallel Graph-Colored AVBD Solver                     */
/* ========================================================================= */

export type GpuAvbdConfig = AvbdStructureConfig;

export interface GpuAvbdStepStats extends AvbdStepStats {
  readonly backend: "webgpu" | "cpu";
  readonly constraintColorCount: number;
  readonly bodyColorCount: number;
  readonly dispatchedColorPasses: number;
}

export interface GpuAvbdPackedBuffers {
  readonly bodyData: Float32Array;
  readonly weldData: Float32Array;
  readonly bodyColorIndices: Uint32Array;
  readonly bodyColorOffsets: Uint32Array;
  readonly constraintColorIndices: Uint32Array;
  readonly constraintColorOffsets: Uint32Array;
  readonly incidentWeldIndices: Uint32Array;
}

/**
 * Parallel graph-colored Augmented Vertex Block Descent solver producing structural
 * equilibrium and fracture parity with `AvbdStructureSolver` while eliminating race
 * conditions across WebGPU compute dispatches.
 */
export class GpuAvbdSolver {
  readonly bodies: AvbdBodyState[] = [];
  readonly welds: AvbdWeldState[] = [];
  readonly fractureEvents: AvbdFractureEvent[] = [];
  readonly wgsl = GPU_AVBD_WGSL;

  private gravity: [number, number, number];
  private iterations: number;
  private substeps: number;
  private groundY: number;
  private damping: number;
  private angularDamping: number;
  private beta: number;
  private gamma: number;
  private defaultMaterial: AvbdMaterialPreset;
  private breakThreshold: number;
  private stepCount = 0;
  private elapsed = 0;

  private bodyWelds: number[][] = [];
  private _constraintColoring: GraphColoringResult = {
    colorCount: 0,
    constraintColors: new Int32Array(0),
    colorGroups: [],
    maxGroupSize: 0
  };
  private _bodyColoring: BodyColoringResult = {
    colorCount: 0,
    bodyColors: new Int32Array(0),
    colorGroups: [],
    maxGroupSize: 0
  };
  private coloringDirty = false;

  // Reusable zero-allocation scratch vectors/quaternions
  private readonly tmpA: [number, number, number] = [0, 0, 0];
  private readonly tmpB: [number, number, number] = [0, 0, 0];
  private readonly tmpC: [number, number, number] = [0, 0, 0];
  private readonly tmpD: [number, number, number] = [0, 0, 0];
  private readonly tmpQ1: [number, number, number, number] = [0, 0, 0, 1];
  private readonly tmpQ2: [number, number, number, number] = [0, 0, 0, 1];

  private gpuDevice: WebGpuComputeDeviceLike | null = null;
  private gpu: GpuAvbdResources | null = null;
  private _gpuFallbackReason: string | undefined = undefined;
  private _gpuReadbacksLanded = 0;
  private displayBatches: readonly (readonly number[])[] | null = null;
  private display: { readonly bodyBuf: WebGpuComputeBufferLike; readonly pack: GpuAvbdDisplay } | null = null;
  private _gpuDisplayStep = -1;
  /** Bumped on every CPU-side state change; readbacks scheduled under an older value are dropped. */
  private gpuGeneration = 0;
  /** CPU bodies/welds must be uploaded before the next GPU dispatch. */
  private gpuUploadDirty = true;
  /** Color tables, uniform slots and bind groups must be rebuilt before the next GPU dispatch. */
  private gpuLayoutDirty = true;
  private gpuReadback: { readonly generation: number; readonly done: Promise<void> } | null = null;
  private gpuLandedFractures = 0;
  private gpuLandedMaxStress = 0;

  constructor(config: GpuAvbdConfig = {}) {
    const g = config.gravity ?? [0, -9.81, 0];
    if (!Array.isArray(g) || g.length !== 3 || !Number.isFinite(g[0]) || !Number.isFinite(g[1]) || !Number.isFinite(g[2])) {
      throw new RangeError("GpuAvbdSolver: gravity must be a finite 3-element vector.");
    }
    this.gravity = [g[0], g[1], g[2]];

    const iterations = config.iterations ?? 10;
    if (!Number.isFinite(iterations) || iterations < 2 || iterations > 200) {
      throw new RangeError(`GpuAvbdSolver: iterations must be finite in [2, 200], received ${String(iterations)}.`);
    }
    this.iterations = Math.floor(iterations);

    const substeps = config.substeps ?? 2;
    if (!Number.isFinite(substeps) || substeps < 1 || substeps > 32) {
      throw new RangeError(`GpuAvbdSolver: substeps must be finite in [1, 32], received ${String(substeps)}.`);
    }
    this.substeps = Math.floor(substeps);

    const groundY = config.groundY ?? 0;
    if (!Number.isFinite(groundY)) {
      throw new RangeError("GpuAvbdSolver: groundY must be finite.");
    }
    this.groundY = groundY;

    const damping = config.damping ?? 0.992;
    const angularDamping = config.angularDamping ?? 0.985;
    if (!Number.isFinite(damping) || damping < 0 || damping > 1 || !Number.isFinite(angularDamping) || angularDamping < 0 || angularDamping > 1) {
      throw new RangeError("GpuAvbdSolver: damping and angularDamping must lie in [0, 1].");
    }
    this.damping = damping;
    this.angularDamping = angularDamping;

    const beta = config.beta ?? 12000;
    const gamma = config.gamma ?? 0.99;
    if (!Number.isFinite(beta) || beta < 0 || !Number.isFinite(gamma) || gamma < 0 || gamma > 1) {
      throw new RangeError("GpuAvbdSolver: beta must be >= 0 and gamma must lie in [0, 1].");
    }
    this.beta = beta;
    this.gamma = gamma;

    const material: AvbdMaterialPreset = config.material ?? "brick";
    if (!AVBD_MATERIAL_NAMES.includes(material)) {
      throw new RangeError(`GpuAvbdSolver: unsupported material "${String(material)}".`);
    }
    this.defaultMaterial = material;

    const breakThreshold = config.breakThreshold ?? 1.0;
    if (!Number.isFinite(breakThreshold) || breakThreshold <= 0) {
      throw new RangeError("GpuAvbdSolver: breakThreshold must be positive and finite.");
    }
    this.breakThreshold = Math.max(0.05, breakThreshold);
  }

  get activeWeldCount(): number {
    let n = 0;
    for (let i = 0; i < this.welds.length; i++) {
      if (!this.welds[i]!.broken) n++;
    }
    return n;
  }

  get brokenWeldCount(): number {
    return this.welds.length - this.activeWeldCount;
  }

  get time(): number {
    return this.elapsed;
  }

  /**
   * `"webgpu"` only while the GPU path is live (device attached and no fallback has happened);
   * `"cpu"` otherwise, including after `detachWebGpuDevice()` or an automatic fallback.
   */
  get backend(): "webgpu" | "cpu" {
    return this.gpu !== null ? "webgpu" : "cpu";
  }

  /**
   * `true` while a GPU -> CPU readback (body + weld staging buffers) is mapped asynchronously.
   * Steps taken meanwhile still dispatch but do not schedule another readback.
   */
  get gpuPendingReadback(): boolean {
    return this.gpuReadback !== null;
  }

  /**
   * Why the solver last left (or could not enter) the WebGPU path: missing device APIs, an
   * initialisation/encode/submit exception, a validation error, a failed readback, or device
   * loss. `undefined` while the GPU path is live, and after a successful `attachWebGpuDevice`.
   */
  /**
   * Number of GPU readbacks that have landed in `bodies[]` / `welds[]` since construction. Callers that edit body state
   * from the CPU (collision projection) should do so once per landed readback and then call `markCpuStateDirty()`;
   * editing every frame while a readback is in flight would discard every readback.
   */
  get gpuReadbacksLanded(): number {
    return this._gpuReadbacksLanded;
  }

  get gpuFallbackReason(): string | undefined {
    return this._gpuFallbackReason;
  }

  get constraintColoring(): GraphColoringResult {
    if (this.coloringDirty) this.recolor();
    return this._constraintColoring;
  }

  get bodyColoring(): BodyColoringResult {
    if (this.coloringDirty) this.recolor();
    return this._bodyColoring;
  }

  /** Recompute deterministic conflict-free constraint & body graph colorings. */
  recolor(): void {
    const edges: ConstraintEdge[] = this.welds.map((w) => ({ bodyA: w.bodyA, bodyB: w.bodyB }));
    const activeEdges: ConstraintEdge[] = [];
    for (let i = 0; i < this.welds.length; i++) {
      const w = this.welds[i]!;
      if (!w.broken) activeEdges.push({ bodyA: w.bodyA, bodyB: w.bodyB });
    }
    const staticMask = this.bodies.map((b) => b.isStatic);
    this._constraintColoring = colorConstraintGraph(edges, this.bodies.length);
    this._bodyColoring = colorBodyGraph(this.bodies.length, activeEdges, staticMask);
    this.coloringDirty = false;
    this.gpuLayoutDirty = true;
  }

  createStructure(
    blocks: readonly AvbdBlockSpec[],
    welds?: readonly AvbdWeldSpec[],
    config?: Partial<GpuAvbdConfig>
  ): this {
    this.bodies.length = 0;
    this.welds.length = 0;
    this.fractureEvents.length = 0;
    this.bodyWelds.length = 0;
    this.stepCount = 0;
    this.elapsed = 0;

    if (config?.gravity) this.gravity = [config.gravity[0], config.gravity[1], config.gravity[2]];
    if (config?.iterations !== undefined) this.iterations = Math.max(2, Math.floor(config.iterations));
    if (config?.substeps !== undefined) this.substeps = Math.max(1, Math.floor(config.substeps));
    if (config?.groundY !== undefined) this.groundY = config.groundY;
    if (config?.damping !== undefined) this.damping = config.damping;
    if (config?.angularDamping !== undefined) this.angularDamping = config.angularDamping;
    if (config?.beta !== undefined) this.beta = config.beta;
    if (config?.gamma !== undefined) this.gamma = config.gamma;
    if (config?.material !== undefined) this.defaultMaterial = config.material;
    if (config?.breakThreshold !== undefined) this.breakThreshold = Math.max(0.05, config.breakThreshold);

    for (let i = 0; i < blocks.length; i++) {
      this.addBlock(blocks[i]!);
    }
    if (welds && welds.length > 0) {
      for (let i = 0; i < welds.length; i++) {
        this.addWeld(welds[i]!);
      }
    } else {
      this.autoWeldTouchingBlocks();
    }
    this.recolor();
    this.markCpuStateDirty();
    return this;
  }

  addBlock(spec: AvbdBlockSpec): number {
    const matName = spec.material ?? this.defaultMaterial;
    const mat = AVBD_MATERIALS[matName];
    if (!mat) {
      throw new RangeError(`GpuAvbdSolver: unsupported AVBD material "${String(matName)}".`);
    }
    if (
      !Number.isFinite(spec.position[0]) || !Number.isFinite(spec.position[1]) || !Number.isFinite(spec.position[2]) ||
      !Number.isFinite(spec.halfExtents[0]) || !Number.isFinite(spec.halfExtents[1]) || !Number.isFinite(spec.halfExtents[2])
    ) {
      throw new RangeError("GpuAvbdSolver.addBlock: position and halfExtents must be finite.");
    }

    const hx = Math.max(0.01, Math.abs(spec.halfExtents[0]));
    const hy = Math.max(0.01, Math.abs(spec.halfExtents[1]));
    const hz = Math.max(0.01, Math.abs(spec.halfExtents[2]));
    const volume = 8 * hx * hy * hz;
    const isStatic = spec.static === true;
    const mass = isStatic ? 0 : Math.max(0.05, spec.mass ?? Math.max(0.5, volume * mat.density * 0.01));
    const invMass = isStatic ? 0 : 1 / mass;

    const rot: [number, number, number, number] = spec.rotation
      ? [spec.rotation[0], spec.rotation[1], spec.rotation[2], spec.rotation[3]]
      : [0, 0, 0, 1];
    normalizeQuatInPlace(rot);

    const ix = isStatic ? 0 : (mass / 3) * (hy * hy + hz * hz);
    const iy = isStatic ? 0 : (mass / 3) * (hx * hx + hz * hz);
    const iz = isStatic ? 0 : (mass / 3) * (hx * hx + hy * hy);

    const index = this.bodies.length;
    const pos: [number, number, number] = [spec.position[0], spec.position[1], spec.position[2]];
    this.bodies.push({
      index,
      id: spec.id ?? `block-${index}`,
      isStatic,
      material: matName,
      mass,
      invMass,
      halfExtents: [hx, hy, hz],
      inertiaDiag: [ix, iy, iz],
      position: [...pos],
      rotation: [...rot],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      prevPos: [...pos],
      prevRot: [...rot],
      inertialPos: [...pos],
      inertialRot: [...rot]
    });
    this.bodyWelds.push([]);
    this.coloringDirty = true;
    this.markCpuStateDirty();
    return index;
  }

  addWeld(spec: AvbdWeldSpec): number {
    const a = this.bodies[spec.bodyA];
    const b = this.bodies[spec.bodyB];
    if (!a || !b) {
      throw new RangeError(`GpuAvbdSolver: invalid weld body indices (${spec.bodyA}, ${spec.bodyB}) for ${this.bodies.length} bodies.`);
    }
    if (spec.bodyA === spec.bodyB) {
      throw new RangeError("GpuAvbdSolver: cannot weld a body to itself.");
    }
    const matA = AVBD_MATERIALS[a.material];
    const matB = AVBD_MATERIALS[b.material];

    let localAnchorA: [number, number, number];
    let localAnchorB: [number, number, number];
    if (spec.localAnchorA && spec.localAnchorB) {
      localAnchorA = [spec.localAnchorA[0], spec.localAnchorA[1], spec.localAnchorA[2]];
      localAnchorB = [spec.localAnchorB[0], spec.localAnchorB[1], spec.localAnchorB[2]];
    } else {
      const worldAnchor: Vec3 = spec.anchorWorld ?? [
        (a.position[0] + b.position[0]) * 0.5,
        (a.position[1] + b.position[1]) * 0.5,
        (a.position[2] + b.position[2]) * 0.5
      ];
      const relA: [number, number, number] = [0, 0, 0];
      const relB: [number, number, number] = [0, 0, 0];
      quatInvRotateVec(a.rotation, [worldAnchor[0] - a.position[0], worldAnchor[1] - a.position[1], worldAnchor[2] - a.position[2]], relA);
      quatInvRotateVec(b.rotation, [worldAnchor[0] - b.position[0], worldAnchor[1] - b.position[1], worldAnchor[2] - b.position[2]], relB);
      localAnchorA = relA;
      localAnchorB = relB;
    }

    const conjA: [number, number, number, number] = [0, 0, 0, 1];
    const restRelRot: [number, number, number, number] = [0, 0, 0, 1];
    quatConj(a.rotation, conjA);
    quatMul(conjA, b.rotation, restRelRot);
    normalizeQuatInPlace(restRelRot);

    const baseStiff = Math.max(100, spec.stiffness ?? Math.min(matA.stiffness, matB.stiffness));
    const yieldForce = Math.max(1, (spec.yieldForce ?? Math.min(matA.yieldForce, matB.yieldForce)) * this.breakThreshold);
    const yieldTorque = Math.max(1, (spec.yieldTorque ?? Math.min(matA.yieldTorque, matB.yieldTorque)) * this.breakThreshold);

    const weldIndex = this.welds.length;
    this.welds.push({
      index: weldIndex,
      bodyA: spec.bodyA,
      bodyB: spec.bodyB,
      localAnchorA,
      localAnchorB,
      restRelRot,
      yieldForce,
      yieldTorque,
      baseStiffness: baseStiff,
      kLin: baseStiff,
      kAng: baseStiff * 0.45,
      lambdaLin: [0, 0, 0],
      lambdaAng: [0, 0, 0],
      broken: false,
      lastStressRatio: 0
    });
    this.bodyWelds[spec.bodyA]!.push(weldIndex);
    this.bodyWelds[spec.bodyB]!.push(weldIndex);
    this.coloringDirty = true;
    this.markCpuStateDirty();
    return weldIndex;
  }

  autoWeldTouchingBlocks(tolerance = 0.08, overrides: Partial<AvbdWeldSpec> = {}): number {
    let created = 0;
    const n = this.bodies.length;
    for (let i = 0; i < n; i++) {
      const a = this.bodies[i]!;
      for (let j = i + 1; j < n; j++) {
        const b = this.bodies[j]!;
        if (a.isStatic && b.isStatic) continue;

        const dx = Math.abs(b.position[0] - a.position[0]) - (a.halfExtents[0] + b.halfExtents[0]);
        const dy = Math.abs(b.position[1] - a.position[1]) - (a.halfExtents[1] + b.halfExtents[1]);
        const dz = Math.abs(b.position[2] - a.position[2]) - (a.halfExtents[2] + b.halfExtents[2]);

        const maxGap = Math.max(dx, dy, dz);
        if (maxGap > tolerance) continue;
        const overlapAxes = (dx < -0.02 ? 1 : 0) + (dy < -0.02 ? 1 : 0) + (dz < -0.02 ? 1 : 0);
        if (overlapAxes < 2) continue;

        const minX = Math.max(a.position[0] - a.halfExtents[0], b.position[0] - b.halfExtents[0]);
        const maxX = Math.min(a.position[0] + a.halfExtents[0], b.position[0] + b.halfExtents[0]);
        const minY = Math.max(a.position[1] - a.halfExtents[1], b.position[1] - b.halfExtents[1]);
        const maxY = Math.min(a.position[1] + a.halfExtents[1], b.position[1] + b.halfExtents[1]);
        const minZ = Math.max(a.position[2] - a.halfExtents[2], b.position[2] - b.halfExtents[2]);
        const maxZ = Math.min(a.position[2] + a.halfExtents[2], b.position[2] + b.halfExtents[2]);

        this.addWeld({
          bodyA: i,
          bodyB: j,
          anchorWorld: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
          ...overrides
        });
        created++;
      }
    }
    return created;
  }

  /**
   * Add `impulse` (N*s) to a dynamic body's linear velocity, plus the angular impulse about the
   * center when `worldPoint` is given. On the WebGPU path this edits the CPU copy (the last
   * landed readback), marks it for re-upload before the next dispatch, and discards any
   * in-flight readback (see `markCpuStateDirty`).
   */
  applyImpulse(bodyIndex: number, impulse: Vec3, worldPoint?: Vec3): void {
    const body = this.bodies[bodyIndex];
    if (!body || body.isStatic) return;
    if (!Number.isFinite(impulse[0]) || !Number.isFinite(impulse[1]) || !Number.isFinite(impulse[2])) return;

    body.velocity[0] += impulse[0] * body.invMass;
    body.velocity[1] += impulse[1] * body.invMass;
    body.velocity[2] += impulse[2] * body.invMass;

    if (worldPoint) {
      const rx = worldPoint[0] - body.position[0];
      const ry = worldPoint[1] - body.position[1];
      const rz = worldPoint[2] - body.position[2];
      const tx = ry * impulse[2] - rz * impulse[1];
      const ty = rz * impulse[0] - rx * impulse[2];
      const tz = rx * impulse[1] - ry * impulse[0];
      if (body.inertiaDiag[0] > 1e-8) body.angularVelocity[0] += tx / body.inertiaDiag[0];
      if (body.inertiaDiag[1] > 1e-8) body.angularVelocity[1] += ty / body.inertiaDiag[1];
      if (body.inertiaDiag[2] > 1e-8) body.angularVelocity[2] += tz / body.inertiaDiag[2];
    }
    this.markCpuStateDirty();
  }

  /**
   * Radial impulse with linear falloff (plus a small upward bias) on every dynamic body within
   * `radius` of `center`, applied through `applyImpulse` (so it re-uploads on the WebGPU path).
   */
  applyExplosion(center: Vec3, radius: number, impulseStrength: number): void {
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(impulseStrength)) return;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]!;
      if (b.isStatic) continue;
      const dx = b.position[0] - center[0];
      const dy = b.position[1] - center[1];
      const dz = b.position[2] - center[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= radius) continue;
      const falloff = 1 - dist / radius;
      const invD = dist > 1e-5 ? 1 / dist : 0;
      const mag = impulseStrength * falloff;
      this.applyImpulse(i, [(dx * invD) * mag, (dy * invD + 0.25) * mag, (dz * invD) * mag]);
    }
  }

  /** Pack bodies, welds, color-group dispatch tables, and adjacency lists for WebGPU storage upload. */
  packGpuBuffers(): GpuAvbdPackedBuffers {
    if (this.coloringDirty) this.recolor();

    const bodyData = new Float32Array(this.bodies.length * GPU_AVBD_BODY_FLOATS);
    const incidentList: number[] = [];
    for (let i = 0; i < this.bodyWelds.length; i++) {
      const inc = this.bodyWelds[i]!;
      for (let k = 0; k < inc.length; k++) incidentList.push(inc[k]!);
    }
    this.fillBodyData(bodyData);
    const weldData = new Float32Array(this.welds.length * GPU_AVBD_WELD_FLOATS);
    this.fillWeldData(weldData);

    const packGroups = (groups: readonly (readonly number[])[]) => {
      const flat: number[] = [];
      const offsets = new Uint32Array(groups.length * 2);
      for (let c = 0; c < groups.length; c++) {
        const g = groups[c]!;
        offsets[c * 2] = flat.length;
        offsets[c * 2 + 1] = g.length;
        for (let k = 0; k < g.length; k++) flat.push(g[k]!);
      }
      return { indices: Uint32Array.from(flat), offsets };
    };

    const bodyPacked = packGroups(this._bodyColoring.colorGroups);
    const constraintPacked = packGroups(this._constraintColoring.colorGroups);

    return {
      bodyData,
      weldData,
      bodyColorIndices: bodyPacked.indices,
      bodyColorOffsets: bodyPacked.offsets,
      constraintColorIndices: constraintPacked.indices,
      constraintColorOffsets: constraintPacked.offsets,
      incidentWeldIndices: Uint32Array.from(incidentList)
    };
  }

  /** Pack `bodies[]` into the 40-float `GpuAvbdBody` layout (`target.length >= bodies * 40`). */
  private fillBodyData(bodyData: Float32Array): void {
    let incStart = 0;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]!;
      const o = i * 40;
      const inc = this.bodyWelds[i]!;
      const mat = AVBD_MATERIALS[b.material];

      bodyData[o] = b.position[0]; bodyData[o + 1] = b.position[1]; bodyData[o + 2] = b.position[2]; bodyData[o + 3] = b.mass;
      bodyData[o + 4] = b.rotation[0]; bodyData[o + 5] = b.rotation[1]; bodyData[o + 6] = b.rotation[2]; bodyData[o + 7] = b.rotation[3];
      bodyData[o + 8] = b.velocity[0]; bodyData[o + 9] = b.velocity[1]; bodyData[o + 10] = b.velocity[2]; bodyData[o + 11] = b.invMass;
      bodyData[o + 12] = b.angularVelocity[0]; bodyData[o + 13] = b.angularVelocity[1]; bodyData[o + 14] = b.angularVelocity[2]; bodyData[o + 15] = mat.friction;
      bodyData[o + 16] = b.halfExtents[0]; bodyData[o + 17] = b.halfExtents[1]; bodyData[o + 18] = b.halfExtents[2]; bodyData[o + 19] = incStart;
      bodyData[o + 20] = b.inertiaDiag[0]; bodyData[o + 21] = b.inertiaDiag[1]; bodyData[o + 22] = b.inertiaDiag[2]; bodyData[o + 23] = inc.length;
      incStart += inc.length;
      bodyData[o + 24] = b.prevPos[0]; bodyData[o + 25] = b.prevPos[1]; bodyData[o + 26] = b.prevPos[2];
      bodyData[o + 28] = b.prevRot[0]; bodyData[o + 29] = b.prevRot[1]; bodyData[o + 30] = b.prevRot[2]; bodyData[o + 31] = b.prevRot[3];
      bodyData[o + 32] = b.inertialPos[0]; bodyData[o + 33] = b.inertialPos[1]; bodyData[o + 34] = b.inertialPos[2];
      bodyData[o + 36] = b.inertialRot[0]; bodyData[o + 37] = b.inertialRot[1]; bodyData[o + 38] = b.inertialRot[2]; bodyData[o + 39] = b.inertialRot[3];
    }
  }

  /** Pack `welds[]` into the 28-float `GpuAvbdWeld` layout (`target.length >= welds * 28`). */
  private fillWeldData(weldData: Float32Array): void {
    const weldU32 = new Uint32Array(weldData.buffer);
    for (let w = 0; w < this.welds.length; w++) {
      const weld = this.welds[w]!;
      const o = w * 28;
      weldU32[o] = weld.bodyA;
      weldU32[o + 1] = weld.bodyB;
      weldU32[o + 2] = weld.broken ? 1 : 0;
      weldU32[o + 3] = Math.max(0, this._constraintColoring.constraintColors[w] ?? 0);
      weldData[o + 4] = weld.localAnchorA[0]; weldData[o + 5] = weld.localAnchorA[1]; weldData[o + 6] = weld.localAnchorA[2]; weldData[o + 7] = weld.yieldForce;
      weldData[o + 8] = weld.localAnchorB[0]; weldData[o + 9] = weld.localAnchorB[1]; weldData[o + 10] = weld.localAnchorB[2]; weldData[o + 11] = weld.yieldTorque;
      weldData[o + 12] = weld.restRelRot[0]; weldData[o + 13] = weld.restRelRot[1]; weldData[o + 14] = weld.restRelRot[2]; weldData[o + 15] = weld.restRelRot[3];
      weldData[o + 16] = weld.lambdaLin[0]; weldData[o + 17] = weld.lambdaLin[1]; weldData[o + 18] = weld.lambdaLin[2]; weldData[o + 19] = weld.kLin;
      weldData[o + 20] = weld.lambdaAng[0]; weldData[o + 21] = weld.lambdaAng[1]; weldData[o + 22] = weld.lambdaAng[2]; weldData[o + 23] = weld.kAng;
      weldData[o + 24] = weld.baseStiffness; weldData[o + 25] = weld.lastStressRatio; weldData[o + 26] = 0; weldData[o + 27] = 0;
    }
  }

  /**
   * Attach a WebGPU compute device and move stepping onto the GPU.
   *
   * Creates an explicit bind group layout matching `GPU_AVBD_WGSL` (binding 0 uniform params,
   * 1-2 read_write body/weld storage, 3-4 read-only color-index/incident-weld storage), an
   * explicit pipeline layout, the 5 compute pipelines, all storage, uniform and MAP_READ staging
   * buffers, and one bind group per uniform slot; then uploads the current CPU state.
   *
   * Returns `false` (and records `gpuFallbackReason`) when the device lacks an API the GPU path
   * needs (`createBindGroupLayout`, `createPipelineLayout`, `createBindGroup`, buffer
   * `mapAsync`/`getMappedRange`/`unmap`) or when creation throws; the solver then keeps the CPU
   * path. Attaching a device while one is already attached detaches the previous one first.
   * If the device exposes `lost`, the solver falls back to the CPU path when it resolves.
   */
  attachWebGpuDevice(device: WebGpuComputeDeviceLike): boolean {
    if (this.gpu) this.detachWebGpuDevice();
    const missing = missingGpuAvbdDeviceApis(device);
    if (missing.length > 0) {
      this._gpuFallbackReason = `WebGPU device lacks ${missing.join(", ")}`;
      return false;
    }
    if (this.coloringDirty) this.recolor();

    const useErrorScope = typeof device.pushErrorScope === "function" && typeof device.popErrorScope === "function";
    let res: GpuAvbdResources | null = null;
    let scopeOpen = false;
    try {
      if (useErrorScope) {
        device.pushErrorScope!("validation");
        scopeOpen = true;
      }
      const shaderModule = device.createShaderModule({ label: "aura3d-gpu-avbd-wgsl", code: GPU_AVBD_WGSL });
      const bindGroupLayout = device.createBindGroupLayout!({
        label: "aura3d-avbd-bind-group-layout",
        entries: [
          { binding: 0, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "uniform", minBindingSize: GPU_AVBD_PARAMS_BYTES } },
          { binding: 1, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "storage" } },
          { binding: 2, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "storage" } },
          { binding: 3, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "read-only-storage" } },
          { binding: 4, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: "read-only-storage" } }
        ]
      });
      const pipelineLayout = device.createPipelineLayout!({
        label: "aura3d-avbd-pipeline-layout",
        bindGroupLayouts: [bindGroupLayout]
      });
      const pipelines = GPU_AVBD_ENTRY_POINTS.map((entryPoint) =>
        device.createComputePipeline({
          label: `aura3d-avbd-${entryPoint}`,
          layout: pipelineLayout,
          compute: { module: shaderModule, entryPoint }
        })
      );
      res = {
        device,
        bindGroupLayout,
        pipelines,
        storage: null,
        paramsBuf: null,
        paramsSlotCapacity: 0,
        paramsBytes: new ArrayBuffer(0),
        paramsF32: new Float32Array(0),
        paramsU32: new Uint32Array(0),
        slots: { primal: [], dual: [], total: 0 },
        bindGroups: [],
        validateNextSubmit: false
      };
      this.gpu = res;
      this.gpuDevice = device;
      this.gpuUploadDirty = true;
      this.gpuLayoutDirty = true;
      this.gpuGeneration++;
      this.prepareGpuResources(res);
      res.validateNextSubmit = true;
      if (scopeOpen) {
        scopeOpen = false;
        this.watchGpuErrorScope(res, "pipeline creation");
      }
    } catch (error) {
      if (scopeOpen) discardErrorScope(device);
      if (res) this.releaseGpuResources(res);
      this.gpu = null;
      this.gpuDevice = null;
      this._gpuFallbackReason = `WebGPU AVBD initialisation failed: ${describeError(error)}`;
      return false;
    }

    this._gpuFallbackReason = undefined;
    const lost = device.lost;
    if (lost && typeof lost.then === "function") {
      lost.then(
        (info) => {
          if (this.gpu === res) {
            this.fallBackToCpu(`WebGPU device lost: ${info?.message || info?.reason || "unknown reason"}`);
          }
        },
        () => {}
      );
    }
    return true;
  }

  /**
   * Detach the WebGPU device, destroy every GPU buffer the solver created, and return to the CPU
   * path. The CPU state continues from the most recent readback that landed, so up to one frame
   * of GPU simulation that had not been read back yet is dropped. Does not set
   * `gpuFallbackReason`. Safe to call when no device is attached.
   */
  detachWebGpuDevice(): void {
    const res = this.gpu;
    this.gpu = null;
    this.gpuDevice = null;
    if (res) this.releaseGpuResources(res);
    this.gpuUploadDirty = true;
    this.gpuLayoutDirty = true;
  }

  /**
   * Tell the solver that code outside it edited `bodies[i]` (position, rotation, velocity,
   * angular velocity) or `welds[w]` directly, e.g. a collision projection pass.
   *
   * On the WebGPU path this re-uploads the CPU body and weld state before the next dispatch and
   * discards any readback that was already in flight, so the stale GPU result cannot overwrite
   * the edit. Because the CPU state is the last landed readback, the upload rewinds the GPU by
   * the frames that had not been read back yet (normally one). Call it only on frames where you
   * actually changed state: calling it every frame while readbacks take longer than a frame to
   * map discards every readback. On the CPU path it only bumps the state generation.
   */
  /**
   * Same-frame GPU display. While the solver runs on WebGPU, every `step()` appends a pack pass to its submit that
   * writes one column-major `T * R * S(2 * halfExtents)` matrix per body of each batch (`batches[b]` lists body
   * indices) into `gpuDisplayBuffers()[b]` (usage `VERTEX | STORAGE`). A renderer on the same device binds those
   * buffers as instance streams, so it draws the poses solved in that frame, not the lagging CPU readback.
   * Returns `false` (nothing changes) when no WebGPU device is attached; the request is kept and applied when one is.
   * The buffers are recreated when the body storage is rebuilt and destroyed on detach.
   */
  enableGpuDisplay(batches: readonly (readonly number[])[]): boolean {
    for (const batch of batches) for (const index of batch) {
      if (!Number.isInteger(index) || index < 0 || index >= this.bodies.length) throw new RangeError(`GpuAvbdSolver.enableGpuDisplay: body index ${String(index)} is out of range.`);
    }
    this.displayBatches = batches.map((batch) => [...batch]);
    this.destroyDisplay();
    return this.gpu !== null;
  }

  /** Stop writing display buffers and destroy them. */
  disableGpuDisplay(): void {
    this.displayBatches = null;
    this.destroyDisplay();
  }

  /**
   * The per-batch instance-matrix buffers written by the latest GPU step, or `undefined` on the CPU path, before the
   * first GPU step, or without `enableGpuDisplay`.
   */
  gpuDisplayBuffers(): readonly GpuDisplayBuffer[] | undefined {
    return this.gpu && this.display && this._gpuDisplayStep >= 0 ? this.display.pack.outputs : undefined;
  }

  /** `step` count whose result the display buffers hold (`-1` before the first packed GPU step). */
  get gpuDisplayStep(): number {
    return this.gpu && this.display ? this._gpuDisplayStep : -1;
  }

  private destroyDisplay(): void {
    this.display?.pack.destroy();
    this.display = null;
    this._gpuDisplayStep = -1;
  }

  private encodeDisplay(res: GpuAvbdResources, encoder: WebGpuComputeCommandEncoderLike, storage: GpuAvbdStorage): void {
    if (!this.displayBatches) return;
    if (!this.display || this.display.bodyBuf !== storage.bodyBuf) {
      this.destroyDisplay();
      this.display = { bodyBuf: storage.bodyBuf, pack: new GpuAvbdDisplay(res.device, storage.bodyBuf, this.displayBatches) };
    }
    this.display.pack.encode(encoder);
    this._gpuDisplayStep = this.stepCount + 1;
  }

  markCpuStateDirty(): void {
    this.gpuGeneration++;
    this.gpuUploadDirty = true;
  }

  /**
   * Resolves once no GPU readback is in flight (immediately on the CPU path). Never rejects.
   * Intended for tests and tools that need the landed GPU state before inspecting `bodies[]`.
   */
  whenGpuIdle(): Promise<void> {
    return this.gpuReadback ? this.gpuReadback.done : Promise.resolve();
  }

  /**
   * Change the solver budget used by subsequent `step()` calls on either backend.
   * `iterations` (primal/dual sweeps per substep) must be an integer in [2, 200], default 10;
   * `substeps` (per `step()` call) must be an integer in [1, 32], default 2. Omitted fields keep
   * their current value. Lower budgets trade weld stiffness and contact accuracy for CPU time,
   * which is the intended use for the CPU fallback on WebGL2.
   */
  setSolverBudget(budget: { readonly iterations?: number; readonly substeps?: number }): void {
    const { iterations, substeps } = budget ?? {};
    if (iterations !== undefined && (!Number.isInteger(iterations) || iterations < 2 || iterations > 200)) {
      throw new RangeError(`GpuAvbdSolver.setSolverBudget: iterations must be an integer in [2, 200], received ${String(iterations)}.`);
    }
    if (substeps !== undefined && (!Number.isInteger(substeps) || substeps < 1 || substeps > 32)) {
      throw new RangeError(`GpuAvbdSolver.setSolverBudget: substeps must be an integer in [1, 32], received ${String(substeps)}.`);
    }
    if (iterations !== undefined) this.iterations = iterations;
    if (substeps !== undefined) this.substeps = substeps;
  }

  /** Current solver budget (`iterations` per substep, `substeps` per `step()`); see `setSolverBudget`. */
  get solverBudget(): { readonly iterations: number; readonly substeps: number } {
    return { iterations: this.iterations, substeps: this.substeps };
  }

  /**
   * Advance the solver by `dt` seconds (clamped to 0.05 s, split into `substeps` substeps of
   * `h = clampedDt / substeps`).
   *
   * CPU path (no device, WebGL2, or after a GPU fallback): runs the graph-colored AVBD substeps
   * synchronously; `bodies[]`, `welds[]` and `fractureEvents` are current when this returns.
   *
   * WebGPU path: does NOT run the CPU substeps. It encodes the same algorithm per substep
   * (warm-start, predict, `iterations` x (primal per body color, dual per weld color), fracture,
   * velocity derivation) into one submit, then copies the body and weld buffers to MAP_READ
   * staging buffers and maps them, with at most one readback in flight (while one is pending,
   * steps still dispatch but schedule no new readback). `bodies[]`, `welds[]` and
   * `fractureEvents` update when a readback lands, so they lag the GPU by at least one frame.
   * The returned stats describe the latest landed readback: `fracturedThisStep` counts
   * fractures that landed since the previous `step()`, `maxStressRatio` is the largest stress
   * ratio in that readback. `step` and `time` advance immediately. If encoding or submitting
   * throws, the solver detaches, records `gpuFallbackReason`, and runs this step on the CPU.
   */
  step(dt: number): GpuAvbdStepStats {
    if (this.coloringDirty) this.recolor();
    if (!Number.isFinite(dt) || dt <= 0) {
      return {
        step: this.stepCount,
        time: this.elapsed,
        activeWelds: this.activeWeldCount,
        brokenWelds: this.brokenWeldCount,
        fracturedThisStep: 0,
        maxStressRatio: 0,
        backend: this.backend,
        constraintColorCount: this._constraintColoring.colorCount,
        bodyColorCount: this._bodyColoring.colorCount,
        dispatchedColorPasses: 0
      };
    }

    const clampedDt = Math.min(dt, 0.05);
    const res = this.gpu;
    if (res) {
      let dispatched = -1;
      try {
        dispatched = this.encodeGpuStep(res, clampedDt);
      } catch (error) {
        this.fallBackToCpu(`WebGPU AVBD step failed: ${describeError(error)}`);
      }
      if (dispatched >= 0) {
        const h = clampedDt / this.substeps;
        for (let sub = 0; sub < this.substeps; sub++) this.elapsed += h;
        this.stepCount++;
        const fractured = this.gpuLandedFractures;
        this.gpuLandedFractures = 0;
        return {
          step: this.stepCount,
          time: this.elapsed,
          activeWelds: this.activeWeldCount,
          brokenWelds: this.brokenWeldCount,
          fracturedThisStep: fractured,
          maxStressRatio: this.gpuLandedMaxStress,
          backend: "webgpu",
          constraintColorCount: this._constraintColoring.colorCount,
          bodyColorCount: this._bodyColoring.colorCount,
          dispatchedColorPasses: dispatched
        };
      }
    }

    const cpu = this.stepCpu(clampedDt);
    this.stepCount++;
    return {
      step: this.stepCount,
      time: this.elapsed,
      activeWelds: this.activeWeldCount,
      brokenWelds: this.brokenWeldCount,
      fracturedThisStep: cpu.fracturedThisStep,
      maxStressRatio: cpu.maxStressRatio,
      backend: "cpu",
      constraintColorCount: this._constraintColoring.colorCount,
      bodyColorCount: this._bodyColoring.colorCount,
      dispatchedColorPasses: cpu.dispatchedColorPasses
    };
  }

  /* ----------------------------- CPU reference path ----------------------------- */

  private stepCpu(clampedDt: number): { fracturedThisStep: number; maxStressRatio: number; dispatchedColorPasses: number } {
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const invH2 = invH * invH;
    const kMax = GPU_AVBD_K_MAX;
    const [gx, gy, gz] = this.gravity;
    const linDamp = Math.pow(this.damping, 1 / this.substeps);
    const angDamp = Math.pow(this.angularDamping, 1 / this.substeps);

    let fracturedThisStep = 0;
    let maxStressRatio = 0;
    let dispatchedColorPasses = 0;

    for (let sub = 0; sub < this.substeps; sub++) {
      this.elapsed += h;

      // 1. Warm-start dual multipliers & adaptive penalties
      for (let w = 0; w < this.welds.length; w++) {
        const weld = this.welds[w]!;
        if (weld.broken) continue;
        weld.lambdaLin[0] *= this.gamma;
        weld.lambdaLin[1] *= this.gamma;
        weld.lambdaLin[2] *= this.gamma;
        weld.lambdaAng[0] *= this.gamma;
        weld.lambdaAng[1] *= this.gamma;
        weld.lambdaAng[2] *= this.gamma;
        weld.kLin = Math.max(weld.baseStiffness, Math.min(kMax, weld.kLin * this.gamma));
        weld.kAng = Math.max(weld.baseStiffness * 0.45, Math.min(kMax, weld.kAng * this.gamma));
      }

      // 2. Inertial prediction
      for (let i = 0; i < this.bodies.length; i++) {
        const b = this.bodies[i]!;
        b.prevPos[0] = b.position[0]; b.prevPos[1] = b.position[1]; b.prevPos[2] = b.position[2];
        b.prevRot[0] = b.rotation[0]; b.prevRot[1] = b.rotation[1]; b.prevRot[2] = b.rotation[2]; b.prevRot[3] = b.rotation[3];
        if (b.isStatic) continue;

        b.inertialPos[0] = b.position[0] + b.velocity[0] * h + gx * h * h;
        b.inertialPos[1] = b.position[1] + b.velocity[1] * h + gy * h * h;
        b.inertialPos[2] = b.position[2] + b.velocity[2] * h + gz * h * h;
        integrateQuat(b.rotation, b.angularVelocity, h, b.inertialRot);

        b.position[0] = b.inertialPos[0]; b.position[1] = b.inertialPos[1]; b.position[2] = b.inertialPos[2];
        b.rotation[0] = b.inertialRot[0]; b.rotation[1] = b.inertialRot[1]; b.rotation[2] = b.inertialRot[2]; b.rotation[3] = b.inertialRot[3];
      }

      const bodyGroups = this._bodyColoring.colorGroups;
      const weldGroups = this._constraintColoring.colorGroups;

      // 3. Parallel Graph-Colored Primal-Dual Vertex Block Descent iterations
      for (let iter = 0; iter < this.iterations; iter++) {
        // 3a. Primal pass: each body color group is conflict-free across all active welds
        for (let color = 0; color < bodyGroups.length; color++) {
          const group = bodyGroups[color]!;
          dispatchedColorPasses++;
          for (let gIdx = 0; gIdx < group.length; gIdx++) {
            const i = group[gIdx]!;
            const b = this.bodies[i]!;
            if (b.isStatic) continue;

            const mInvH2 = b.mass * invH2;
            let h00 = mInvH2, h01 = 0, h02 = 0;
            let h11 = mInvH2, h12 = 0;
            let h22 = mInvH2;
            let g0 = mInvH2 * (b.position[0] - b.inertialPos[0]);
            let g1 = mInvH2 * (b.position[1] - b.inertialPos[1]);
            let g2 = mInvH2 * (b.position[2] - b.inertialPos[2]);

            const a00Base = Math.max(1e-4, b.inertiaDiag[0]) * invH2;
            const a11Base = Math.max(1e-4, b.inertiaDiag[1]) * invH2;
            const a22Base = Math.max(1e-4, b.inertiaDiag[2]) * invH2;
            let ah00 = a00Base, ah01 = 0, ah02 = 0;
            let ah11 = a11Base, ah12 = 0;
            let ah22 = a22Base;

            quatAngleError(b.rotation, b.inertialRot, this.tmpA);
            let ag0 = a00Base * this.tmpA[0];
            let ag1 = a11Base * this.tmpA[1];
            let ag2 = a22Base * this.tmpA[2];

            const incident = this.bodyWelds[i]!;
            for (let k = 0; k < incident.length; k++) {
              const weld = this.welds[incident[k]!]!;
              if (weld.broken) continue;

              const bodyA = this.bodies[weld.bodyA]!;
              const bodyB = this.bodies[weld.bodyB]!;
              const sign = weld.bodyA === i ? 1 : -1;

              quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
              quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);

              const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
              const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
              const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);

              let fx = weld.lambdaLin[0] + weld.kLin * cx;
              let fy = weld.lambdaLin[1] + weld.kLin * cy;
              let fz = weld.lambdaLin[2] + weld.kLin * cz;
              let kLinEff = weld.kLin;
              const fNorm = Math.hypot(fx, fy, fz);
              if (fNorm > weld.yieldForce) {
                const s = weld.yieldForce / fNorm;
                fx *= s; fy *= s; fz *= s; kLinEff *= s;
              }

              g0 += sign * fx; g1 += sign * fy; g2 += sign * fz;
              h00 += kLinEff; h11 += kLinEff; h22 += kLinEff;

              const r = sign > 0 ? this.tmpA : this.tmpB;
              const rx = r[0], ry = r[1], rz = r[2];
              ag0 += ry * (sign * fz) - rz * (sign * fy);
              ag1 += rz * (sign * fx) - rx * (sign * fz);
              ag2 += rx * (sign * fy) - ry * (sign * fx);

              const r2 = rx * rx + ry * ry + rz * rz;
              ah00 += kLinEff * (r2 - rx * rx);
              ah01 -= kLinEff * (rx * ry);
              ah02 -= kLinEff * (rx * rz);
              ah11 += kLinEff * (r2 - ry * ry);
              ah12 -= kLinEff * (ry * rz);
              ah22 += kLinEff * (r2 - rz * rz);

              quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
              quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
              let tx = weld.lambdaAng[0] + weld.kAng * this.tmpC[0];
              let ty = weld.lambdaAng[1] + weld.kAng * this.tmpC[1];
              let tz = weld.lambdaAng[2] + weld.kAng * this.tmpC[2];
              let kAngEff = weld.kAng;
              const tNorm = Math.hypot(tx, ty, tz);
              if (tNorm > weld.yieldTorque) {
                const s = weld.yieldTorque / tNorm;
                tx *= s; ty *= s; tz *= s; kAngEff *= s;
              }
              ag0 += sign * tx; ag1 += sign * ty; ag2 += sign * tz;
              ah00 += kAngEff; ah11 += kAngEff; ah22 += kAngEff;
            }

            // Ground contact + Coulomb friction
            const supportY = boxSupportY(b.rotation, b.halfExtents);
            const pen = this.groundY - (b.position[1] - supportY);
            if (pen > 0) {
              const kGround = mInvH2 * 10;
              g1 -= kGround * pen;
              h11 += kGround;
              const mat = AVBD_MATERIALS[b.material];
              const kFric = Math.min(kGround * mat.friction, mInvH2 * 4);
              g0 += kFric * (b.position[0] - b.prevPos[0]);
              g2 += kFric * (b.position[2] - b.prevPos[2]);
              h00 += kFric; h22 += kFric;
            }

            // Non-welded debris AABB separation
            for (let j = 0; j < this.bodies.length; j++) {
              if (j === i) continue;
              const other = this.bodies[j]!;
              const ox = b.halfExtents[0] + other.halfExtents[0] - Math.abs(b.position[0] - other.position[0]);
              const oy = b.halfExtents[1] + other.halfExtents[1] - Math.abs(b.position[1] - other.position[1]);
              const oz = b.halfExtents[2] + other.halfExtents[2] - Math.abs(b.position[2] - other.position[2]);
              if (ox <= 0 || oy <= 0 || oz <= 0) continue;

              let welded = false;
              for (let k = 0; k < incident.length; k++) {
                const ww = this.welds[incident[k]!]!;
                if (!ww.broken && (ww.bodyA === j || ww.bodyB === j)) {
                  welded = true;
                  break;
                }
              }
              if (welded) continue;

              const kCol = mInvH2 * 4;
              if (oy <= ox && oy <= oz) {
                const dir = b.position[1] - other.position[1] >= 0 ? 1 : -1;
                g1 -= kCol * oy * dir;
                h11 += kCol;
              } else if (ox <= oz) {
                const dir = b.position[0] - other.position[0] >= 0 ? 1 : -1;
                g0 -= kCol * ox * dir;
                h00 += kCol;
              } else {
                const dir = b.position[2] - other.position[2] >= 0 ? 1 : -1;
                g2 -= kCol * oz * dir;
                h22 += kCol;
              }
            }

            solveSpd3x3(h00, h01, h02, h11, h12, h22, -g0, -g1, -g2, this.tmpD);
            const dLen = Math.hypot(this.tmpD[0], this.tmpD[1], this.tmpD[2]);
            const linScale = dLen > 0.35 ? 0.35 / dLen : 1;
            b.position[0] += this.tmpD[0] * linScale;
            b.position[1] += this.tmpD[1] * linScale;
            b.position[2] += this.tmpD[2] * linScale;

            solveSpd3x3(ah00, ah01, ah02, ah11, ah12, ah22, -ag0, -ag1, -ag2, this.tmpD);
            const aLen = Math.hypot(this.tmpD[0], this.tmpD[1], this.tmpD[2]);
            const angScale = aLen > 0.45 ? 0.45 / aLen : 1;
            this.tmpD[0] *= angScale;
            this.tmpD[1] *= angScale;
            this.tmpD[2] *= angScale;
            integrateQuat(b.rotation, this.tmpD, 1, this.tmpQ2);
            b.rotation[0] = this.tmpQ2[0]; b.rotation[1] = this.tmpQ2[1]; b.rotation[2] = this.tmpQ2[2]; b.rotation[3] = this.tmpQ2[3];
          }
        }

        // 3b. Dual pass: dispatched per conflict-free constraint color group
        for (let color = 0; color < weldGroups.length; color++) {
          const group = weldGroups[color]!;
          dispatchedColorPasses++;
          for (let gIdx = 0; gIdx < group.length; gIdx++) {
            const weld = this.welds[group[gIdx]!]!;
            if (weld.broken) continue;

            const bodyA = this.bodies[weld.bodyA]!;
            const bodyB = this.bodies[weld.bodyB]!;
            quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
            quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);

            const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
            const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
            const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);
            weld.lambdaLin[0] += weld.kLin * cx;
            weld.lambdaLin[1] += weld.kLin * cy;
            weld.lambdaLin[2] += weld.kLin * cz;

            const fMag = Math.hypot(weld.lambdaLin[0], weld.lambdaLin[1], weld.lambdaLin[2]);
            if (fMag > weld.yieldForce) {
              const s = weld.yieldForce / fMag;
              weld.lambdaLin[0] *= s; weld.lambdaLin[1] *= s; weld.lambdaLin[2] *= s;
            } else {
              weld.kLin = Math.min(kMax, weld.kLin + this.beta * Math.hypot(cx, cy, cz));
            }

            quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
            quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
            weld.lambdaAng[0] += weld.kAng * this.tmpC[0];
            weld.lambdaAng[1] += weld.kAng * this.tmpC[1];
            weld.lambdaAng[2] += weld.kAng * this.tmpC[2];

            const tMag = Math.hypot(weld.lambdaAng[0], weld.lambdaAng[1], weld.lambdaAng[2]);
            if (tMag > weld.yieldTorque) {
              const s = weld.yieldTorque / tMag;
              weld.lambdaAng[0] *= s; weld.lambdaAng[1] *= s; weld.lambdaAng[2] *= s;
            } else {
              weld.kAng = Math.min(kMax, weld.kAng + this.beta * 0.5 * Math.hypot(this.tmpC[0], this.tmpC[1], this.tmpC[2]));
            }
          }
        }
      }

      // 4. Structural load-path yield fracture check
      for (let w = 0; w < this.welds.length; w++) {
        const weld = this.welds[w]!;
        if (weld.broken) continue;

        const bodyA = this.bodies[weld.bodyA]!;
        const bodyB = this.bodies[weld.bodyB]!;
        quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
        quatRotateVec(bodyB.rotation, weld.localAnchorB, this.tmpB);
        const cx = (bodyA.position[0] + this.tmpA[0]) - (bodyB.position[0] + this.tmpB[0]);
        const cy = (bodyA.position[1] + this.tmpA[1]) - (bodyB.position[1] + this.tmpB[1]);
        const cz = (bodyA.position[2] + this.tmpA[2]) - (bodyB.position[2] + this.tmpB[2]);
        const forceMag = Math.hypot(
          weld.lambdaLin[0] + weld.kLin * cx,
          weld.lambdaLin[1] + weld.kLin * cy,
          weld.lambdaLin[2] + weld.kLin * cz
        );

        quatMul(bodyA.rotation, weld.restRelRot, this.tmpQ1);
        quatAngleError(this.tmpQ1, bodyB.rotation, this.tmpC);
        const torqueMag = Math.hypot(
          weld.lambdaAng[0] + weld.kAng * this.tmpC[0],
          weld.lambdaAng[1] + weld.kAng * this.tmpC[1],
          weld.lambdaAng[2] + weld.kAng * this.tmpC[2]
        );

        const stressRatio = forceMag / weld.yieldForce + torqueMag / weld.yieldTorque;
        weld.lastStressRatio = stressRatio;
        if (stressRatio > maxStressRatio) maxStressRatio = stressRatio;

        if (stressRatio >= 1.0) {
          weld.broken = true;
          fracturedThisStep++;
          this.coloringDirty = true;
          this.fractureEvents.push({
            step: this.stepCount + 1,
            time: this.elapsed,
            weldIndex: w,
            bodyA: weld.bodyA,
            bodyB: weld.bodyB,
            force: forceMag,
            torque: torqueMag,
            stressRatio,
            anchorWorld: [
              bodyA.position[0] + this.tmpA[0],
              bodyA.position[1] + this.tmpA[1],
              bodyA.position[2] + this.tmpA[2]
            ]
          });
        }
      }

      // 5. Velocity derivation + ground clamp
      for (let i = 0; i < this.bodies.length; i++) {
        const b = this.bodies[i]!;
        if (b.isStatic) continue;

        const supportY = boxSupportY(b.rotation, b.halfExtents);
        if (b.position[1] - supportY < this.groundY) {
          b.position[1] = this.groundY + supportY;
        }
        b.velocity[0] = (b.position[0] - b.prevPos[0]) * invH * linDamp;
        b.velocity[1] = (b.position[1] - b.prevPos[1]) * invH * linDamp;
        b.velocity[2] = (b.position[2] - b.prevPos[2]) * invH * linDamp;

        quatAngleError(b.rotation, b.prevRot, this.tmpA);
        b.angularVelocity[0] = this.tmpA[0] * invH * angDamp;
        b.angularVelocity[1] = this.tmpA[1] * invH * angDamp;
        b.angularVelocity[2] = this.tmpA[2] * invH * angDamp;
      }
    }

    if (fracturedThisStep > 0) this.gpuUploadDirty = true;
    return { fracturedThisStep, maxStressRatio, dispatchedColorPasses };
  }

  /* -------------------------------- WebGPU path -------------------------------- */

  /** (Re)allocate storage buffers, color tables, uniform slots and bind groups as needed. */
  private prepareGpuResources(res: GpuAvbdResources): void {
    const device = res.device;
    const n = this.bodies.length;
    const m = this.welds.length;
    let incidentTotal = 0;
    for (let i = 0; i < this.bodyWelds.length; i++) incidentTotal += this.bodyWelds[i]!.length;

    let storage = res.storage;
    if (!storage || storage.bodyCount !== n || storage.weldCount !== m || storage.incidentCount !== incidentTotal) {
      if (this.gpuReadback) this.gpuGeneration++; // in-flight readback targets the old layout
      if (storage) destroyStorage(storage);
      const bodyBytes = Math.max(GPU_AVBD_BODY_BYTES, n * GPU_AVBD_BODY_BYTES);
      const weldBytes = Math.max(GPU_AVBD_WELD_BYTES, m * GPU_AVBD_WELD_BYTES);
      const colorCount = this.dynamicBodyCount() + m;
      const storageUsage = GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST | GPU_BUFFER_USAGE_COPY_SRC;
      const readUsage = GPU_BUFFER_USAGE_MAP_READ | GPU_BUFFER_USAGE_COPY_DST;
      storage = {
        bodyCount: n,
        weldCount: m,
        incidentCount: incidentTotal,
        bodyBytes,
        weldBytes,
        bodyBuf: device.createBuffer({ label: "aura3d-avbd-bodies", size: bodyBytes, usage: storageUsage }),
        weldBuf: device.createBuffer({ label: "aura3d-avbd-welds", size: weldBytes, usage: storageUsage }),
        colorIdxBuf: device.createBuffer({
          label: "aura3d-avbd-color-indices",
          size: Math.max(16, colorCount * 4),
          usage: GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST
        }),
        colorIdxCapacity: Math.max(4, colorCount),
        incidentBuf: device.createBuffer({
          label: "aura3d-avbd-incident-welds",
          size: Math.max(16, incidentTotal * 4),
          usage: GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST
        }),
        bodyStaging: device.createBuffer({ label: "aura3d-avbd-bodies-readback", size: bodyBytes, usage: readUsage }),
        weldStaging: device.createBuffer({ label: "aura3d-avbd-welds-readback", size: weldBytes, usage: readUsage }),
        bodyData: new Float32Array(n * GPU_AVBD_BODY_FLOATS),
        weldData: new Float32Array(m * GPU_AVBD_WELD_FLOATS)
      };
      res.storage = storage;
      for (const buf of [storage.bodyStaging, storage.weldStaging]) {
        if (typeof buf.mapAsync !== "function" || typeof buf.getMappedRange !== "function" || typeof buf.unmap !== "function") {
          throw new Error("MAP_READ staging buffers lack mapAsync/getMappedRange/unmap");
        }
      }
      const incident = new Uint32Array(Math.max(4, incidentTotal));
      let k = 0;
      for (let i = 0; i < this.bodyWelds.length; i++) {
        const inc = this.bodyWelds[i]!;
        for (let j = 0; j < inc.length; j++) incident[k++] = inc[j]!;
      }
      device.queue.writeBuffer(storage.incidentBuf, 0, incident);
      this.gpuUploadDirty = true;
      this.gpuLayoutDirty = true;
    }

    if (this.gpuLayoutDirty) {
      if (this.coloringDirty) this.recolor();
      const bodyGroups = this._bodyColoring.colorGroups;
      const weldGroups = this._constraintColoring.colorGroups;
      let total = 0;
      for (const g of bodyGroups) total += g.length;
      for (const g of weldGroups) total += g.length;
      if (total > storage.colorIdxCapacity) {
        storage.colorIdxBuf.destroy?.();
        storage.colorIdxBuf = device.createBuffer({
          label: "aura3d-avbd-color-indices",
          size: total * 4,
          usage: GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST
        });
        storage.colorIdxCapacity = total;
      }
      // Shared colorIndices layout: all body color groups first, then all weld color groups.
      const indices = new Uint32Array(Math.max(4, total));
      const primal: { offset: number; count: number }[] = [];
      const dual: { offset: number; count: number }[] = [];
      let cursor = 0;
      for (const g of bodyGroups) {
        primal.push({ offset: cursor, count: g.length });
        for (let k = 0; k < g.length; k++) indices[cursor++] = g[k]!;
      }
      for (const g of weldGroups) {
        dual.push({ offset: cursor, count: g.length });
        for (let k = 0; k < g.length; k++) indices[cursor++] = g[k]!;
      }
      device.queue.writeBuffer(storage.colorIdxBuf, 0, indices);

      // Slot 0: warm-start / predict / fracture phase; slot 1: velocity-derive phase;
      // then one slot per primal body color and one per dual weld color.
      const slotTotal = 2 + primal.length + dual.length;
      if (!res.paramsBuf || slotTotal > res.paramsSlotCapacity) {
        res.paramsBuf?.destroy?.();
        const capacity = slotTotal + 8;
        res.paramsBuf = device.createBuffer({
          label: "aura3d-avbd-params",
          size: capacity * GPU_AVBD_PARAMS_SLOT_STRIDE,
          usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST
        });
        res.paramsSlotCapacity = capacity;
        res.paramsBytes = new ArrayBuffer(capacity * GPU_AVBD_PARAMS_SLOT_STRIDE);
        res.paramsF32 = new Float32Array(res.paramsBytes);
        res.paramsU32 = new Uint32Array(res.paramsBytes);
      }
      res.slots = { primal, dual, total: slotTotal };
      const bindGroups: unknown[] = [];
      for (let slot = 0; slot < slotTotal; slot++) {
        bindGroups.push(
          device.createBindGroup!({
            label: `aura3d-avbd-bind-group-slot${slot}`,
            layout: res.bindGroupLayout,
            entries: [
              { binding: 0, resource: { buffer: res.paramsBuf, offset: slot * GPU_AVBD_PARAMS_SLOT_STRIDE, size: GPU_AVBD_PARAMS_BYTES } },
              { binding: 1, resource: { buffer: storage.bodyBuf } },
              { binding: 2, resource: { buffer: storage.weldBuf } },
              { binding: 3, resource: { buffer: storage.colorIdxBuf } },
              { binding: 4, resource: { buffer: storage.incidentBuf } }
            ]
          })
        );
      }
      res.bindGroups = bindGroups;
      this.gpuLayoutDirty = false;
    }

    if (this.gpuUploadDirty) {
      this.fillBodyData(storage.bodyData);
      this.fillWeldData(storage.weldData);
      if (storage.bodyData.length > 0) device.queue.writeBuffer(storage.bodyBuf, 0, storage.bodyData);
      if (storage.weldData.length > 0) device.queue.writeBuffer(storage.weldBuf, 0, storage.weldData);
      this.gpuUploadDirty = false;
    }
  }

  /** Encode + submit one `step()` worth of GPU work; returns the number of color passes. */
  private encodeGpuStep(res: GpuAvbdResources, clampedDt: number): number {
    const device = res.device;
    // Capture asynchronous validation errors on the first submit and whenever bind groups /
    // buffers are rebuilt, without paying for an error scope every steady frame.
    const watch =
      (res.validateNextSubmit || this.gpuLayoutDirty) &&
      typeof device.pushErrorScope === "function" &&
      typeof device.popErrorScope === "function";
    if (watch) {
      res.validateNextSubmit = false;
      device.pushErrorScope!("validation");
    }
    try {
      return this.encodeGpuStepInScope(res, clampedDt, watch);
    } catch (error) {
      if (watch) discardErrorScope(device);
      throw error;
    }
  }

  private encodeGpuStepInScope(res: GpuAvbdResources, clampedDt: number, watch: boolean): number {
    const device = res.device;
    this.prepareGpuResources(res);
    const storage = res.storage!;
    const h = clampedDt / this.substeps;
    const invH = 1 / h;
    const n = this.bodies.length;
    const m = this.welds.length;

    // Write every uniform slot (all writeBuffer calls land before the submit below executes).
    const f32 = res.paramsF32;
    const u32 = res.paramsU32;
    const writeSlot = (slot: number, offset: number, count: number) => {
      const o = (slot * GPU_AVBD_PARAMS_SLOT_STRIDE) >> 2;
      f32[o] = this.gravity[0]; f32[o + 1] = this.gravity[1]; f32[o + 2] = this.gravity[2]; f32[o + 3] = h;
      f32[o + 4] = invH; f32[o + 5] = invH * invH; f32[o + 6] = this.gamma; f32[o + 7] = this.beta;
      f32[o + 8] = Math.pow(this.damping, 1 / this.substeps);
      f32[o + 9] = Math.pow(this.angularDamping, 1 / this.substeps);
      f32[o + 10] = this.groundY; f32[o + 11] = GPU_AVBD_K_MAX;
      u32[o + 12] = n; u32[o + 13] = m; u32[o + 14] = offset; u32[o + 15] = count;
    };
    const { primal, dual, total } = res.slots;
    writeSlot(0, 0, 0);
    writeSlot(1, 1, 0); // finalize phase 1 = velocity derivation
    for (let c = 0; c < primal.length; c++) writeSlot(2 + c, primal[c]!.offset, primal[c]!.count);
    for (let c = 0; c < dual.length; c++) writeSlot(2 + primal.length + c, dual[c]!.offset, dual[c]!.count);
    device.queue.writeBuffer(res.paramsBuf!, 0, res.paramsBytes, 0, total * GPU_AVBD_PARAMS_SLOT_STRIDE);

    const groups = (count: number) => Math.ceil(Math.max(1, count) / 64);
    const wgBodies = groups(n);
    const wgWelds = groups(m);
    const [pWarm, pPredict, pPrimal, pDual, pFinal] = res.pipelines;
    const bg = res.bindGroups;

    const encoder = device.createCommandEncoder({ label: "aura3d-gpu-avbd-step" });
    const pass = encoder.beginComputePass({ label: "aura3d-avbd-step" });
    let dispatchedColorPasses = 0;
    for (let sub = 0; sub < this.substeps; sub++) {
      pass.setPipeline(pWarm); pass.setBindGroup(0, bg[0]); pass.dispatchWorkgroups(wgWelds);
      pass.setPipeline(pPredict); pass.setBindGroup(0, bg[0]); pass.dispatchWorkgroups(wgBodies);
      for (let iter = 0; iter < this.iterations; iter++) {
        pass.setPipeline(pPrimal);
        for (let c = 0; c < primal.length; c++) {
          pass.setBindGroup(0, bg[2 + c]);
          pass.dispatchWorkgroups(groups(primal[c]!.count));
          dispatchedColorPasses++;
        }
        pass.setPipeline(pDual);
        for (let c = 0; c < dual.length; c++) {
          pass.setBindGroup(0, bg[2 + primal.length + c]);
          pass.dispatchWorkgroups(groups(dual[c]!.count));
          dispatchedColorPasses++;
        }
      }
      pass.setPipeline(pFinal);
      pass.setBindGroup(0, bg[0]); pass.dispatchWorkgroups(wgWelds); // fracture
      pass.setBindGroup(0, bg[1]); pass.dispatchWorkgroups(wgBodies); // velocity derivation
    }
    pass.end();
    this.encodeDisplay(res, encoder, storage);

    const scheduleReadback = this.gpuReadback === null;
    if (scheduleReadback) {
      if (typeof encoder.copyBufferToBuffer !== "function") {
        throw new Error("GPUCommandEncoder lacks copyBufferToBuffer");
      }
      encoder.copyBufferToBuffer(storage.bodyBuf, 0, storage.bodyStaging, 0, storage.bodyBytes);
      if (m > 0) encoder.copyBufferToBuffer(storage.weldBuf, 0, storage.weldStaging, 0, storage.weldBytes);
    }
    device.queue.submit([encoder.finish()]);
    if (watch) this.watchGpuErrorScope(res, "step dispatch");
    // Past this point nothing may throw: the error scope has been popped.
    if (scheduleReadback) {
      let endTime = this.elapsed;
      for (let sub = 0; sub < this.substeps; sub++) endTime += h;
      this.startGpuReadback(res, storage, this.stepCount + 1, endTime);
    }
    return dispatchedColorPasses;
  }

  private startGpuReadback(res: GpuAvbdResources, storage: GpuAvbdStorage, step: number, time: number): void {
    const generation = this.gpuGeneration;
    const readWelds = storage.weldCount > 0;
    let mapped: Promise<unknown>;
    try {
      mapped = Promise.all([
        storage.bodyStaging.mapAsync!(GPU_MAP_MODE_READ),
        readWelds ? storage.weldStaging.mapAsync!(GPU_MAP_MODE_READ) : Promise.resolve()
      ]);
    } catch (error) {
      // Surface synchronous mapAsync failures through the async path (the submit already happened).
      mapped = Promise.reject(error);
    }
    const done = mapped.then(
      () => {
        const live = this.gpu === res && res.storage === storage;
        try {
          if (live && generation === this.gpuGeneration) {
            this.unpackGpuReadback(
              new Float32Array(storage.bodyStaging.getMappedRange!()),
              readWelds ? new Float32Array(storage.weldStaging.getMappedRange!()) : new Float32Array(0),
              step,
              time
            );
          }
        } finally {
          if (live) {
            storage.bodyStaging.unmap!();
            if (readWelds) storage.weldStaging.unmap!();
          }
        }
      },
      (error: unknown) => {
        if (this.gpu === res && res.storage === storage) {
          this.fallBackToCpu(`WebGPU AVBD readback failed: ${describeError(error)}`);
        }
      }
    ).then(
      () => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
      },
      (error: unknown) => {
        if (this.gpuReadback?.done === done) this.gpuReadback = null;
        if (this.gpu === res) this.fallBackToCpu(`WebGPU AVBD readback failed: ${describeError(error)}`);
      }
    );
    this.gpuReadback = { generation, done };
  }

  private unpackGpuReadback(bodyData: Float32Array, weldData: Float32Array, step: number, time: number): void {
    this._gpuReadbacksLanded += 1;
    const n = Math.min(this.bodies.length, Math.floor(bodyData.length / GPU_AVBD_BODY_FLOATS));
    for (let i = 0; i < n; i++) {
      const b = this.bodies[i]!;
      const o = i * GPU_AVBD_BODY_FLOATS;
      b.position[0] = bodyData[o]!; b.position[1] = bodyData[o + 1]!; b.position[2] = bodyData[o + 2]!;
      b.rotation[0] = bodyData[o + 4]!; b.rotation[1] = bodyData[o + 5]!; b.rotation[2] = bodyData[o + 6]!; b.rotation[3] = bodyData[o + 7]!;
      b.velocity[0] = bodyData[o + 8]!; b.velocity[1] = bodyData[o + 9]!; b.velocity[2] = bodyData[o + 10]!;
      b.angularVelocity[0] = bodyData[o + 12]!; b.angularVelocity[1] = bodyData[o + 13]!; b.angularVelocity[2] = bodyData[o + 14]!;
      b.prevPos[0] = bodyData[o + 24]!; b.prevPos[1] = bodyData[o + 25]!; b.prevPos[2] = bodyData[o + 26]!;
      b.prevRot[0] = bodyData[o + 28]!; b.prevRot[1] = bodyData[o + 29]!; b.prevRot[2] = bodyData[o + 30]!; b.prevRot[3] = bodyData[o + 31]!;
      b.inertialPos[0] = bodyData[o + 32]!; b.inertialPos[1] = bodyData[o + 33]!; b.inertialPos[2] = bodyData[o + 34]!;
      b.inertialRot[0] = bodyData[o + 36]!; b.inertialRot[1] = bodyData[o + 37]!; b.inertialRot[2] = bodyData[o + 38]!; b.inertialRot[3] = bodyData[o + 39]!;
    }

    const weldU32 = new Uint32Array(weldData.buffer, weldData.byteOffset, weldData.length);
    const m = Math.min(this.welds.length, Math.floor(weldData.length / GPU_AVBD_WELD_FLOATS));
    let maxStress = 0;
    for (let w = 0; w < m; w++) {
      const weld = this.welds[w]!;
      if (weld.broken) continue; // fractures are permanent; CPU-side breaks win
      const o = w * GPU_AVBD_WELD_FLOATS;
      weld.lambdaLin[0] = weldData[o + 16]!; weld.lambdaLin[1] = weldData[o + 17]!; weld.lambdaLin[2] = weldData[o + 18]!;
      weld.kLin = weldData[o + 19]!;
      weld.lambdaAng[0] = weldData[o + 20]!; weld.lambdaAng[1] = weldData[o + 21]!; weld.lambdaAng[2] = weldData[o + 22]!;
      weld.kAng = weldData[o + 23]!;
      weld.lastStressRatio = weldData[o + 25]!;
      if (weld.lastStressRatio > maxStress) maxStress = weld.lastStressRatio;
      if (weldU32[o + 2] !== 0) {
        weld.broken = true;
        this.coloringDirty = true;
        this.gpuLandedFractures++;
        const bodyA = this.bodies[weld.bodyA]!;
        quatRotateVec(bodyA.rotation, weld.localAnchorA, this.tmpA);
        this.fractureEvents.push({
          step,
          time,
          weldIndex: w,
          bodyA: weld.bodyA,
          bodyB: weld.bodyB,
          force: weldData[o + 26]!,
          torque: weldData[o + 27]!,
          stressRatio: weld.lastStressRatio,
          anchorWorld: [
            bodyA.position[0] + this.tmpA[0],
            bodyA.position[1] + this.tmpA[1],
            bodyA.position[2] + this.tmpA[2]
          ]
        });
      }
    }
    this.gpuLandedMaxStress = maxStress;
  }

  private fallBackToCpu(reason: string): void {
    this._gpuFallbackReason = reason;
    this.detachWebGpuDevice();
  }

  private releaseGpuResources(res: GpuAvbdResources): void {
    this.destroyDisplay();
    if (res.storage) destroyStorage(res.storage);
    res.storage = null;
    res.paramsBuf?.destroy?.();
    res.paramsBuf = null;
    res.bindGroups = [];
    this.gpuReadback = null;
  }

  private watchGpuErrorScope(res: GpuAvbdResources, label: string): void {
    const popped = res.device.popErrorScope?.();
    if (!popped || typeof popped.then !== "function") return;
    popped.then(
      (error) => {
        if (error && this.gpu === res) {
          this.fallBackToCpu(`WebGPU validation error during ${label}: ${error.message ?? "unknown error"}`);
        }
      },
      () => {}
    );
  }

  private dynamicBodyCount(): number {
    let n = 0;
    for (let i = 0; i < this.bodies.length; i++) if (!this.bodies[i]!.isStatic) n++;
    return n;
  }

  getBodyTransform(index: number): { readonly position: Vec3; readonly rotation: Quat } {
    const b = this.bodies[index];
    if (!b) throw new RangeError(`GpuAvbdSolver: unknown AVBD body index ${index}.`);
    return {
      position: [b.position[0], b.position[1], b.position[2]],
      rotation: [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]]
    };
  }
}
