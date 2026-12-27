/**
 * Physics-FX simulation drivers (audit row 12).
 *
 * `physics.particleFluids`, `physics.mpm`, `physics.rope`, `physics.deformable`, `physics.destructible`,
 * `physics.gpuAvbd` and `effects.cloth` own a solver. A driver connects that solver to the node the builder
 * emitted: the app loop (`createAuraApp`, both `requestAnimationFrame` frames and `app.step` / `app.advance`)
 * finds the driver on the mounted node through {@link AURA_SIM_DRIVER}, steps the solver, collides it with the
 * app's Rapier colliders, and writes the result into the node's runtime handle through the streaming paths:
 * `pointStreamOf(handle).write` for particle sims, `handle.updateAttribute` (dirty-range vertex upload, no
 * reallocation) for meshes whose vertex count is stable, `handle.setGeometry` when topology changes (a rope
 * snaps, cloth tears), and `handle.setInstanceMatrices` for rigid fragments.
 *
 * The app core only reads the global symbol, so none of this code is on the minimal boot path: it is loaded
 * by the builders that create drivers.
 */

import { nativeProjectPointOutOfCollider, type Collider, type RigidBody } from "@aura3d/physics/solverless";
import { pointStreamOf } from "../nodes/pointStream.js";
import type { AuraRuntimeNodeHandle, AuraVec3 } from "../nodes/types.js";

/** Global key the app core reads on mounted nodes; the value is an {@link AuraSimDriver}. */
export const AURA_SIM_DRIVER: unique symbol = Symbol.for("aura3d.physicsFx.simDriver") as never;

/**
 * Global key on a runtime node handle whose value is the `RenderItem.gpuStreams` the compiler attaches to that node's
 * draw: GPU-resident vertex / instance buffers a WebGPU solver wrote in the current frame. The compiler only reads
 * the symbol, so no solver code is on its path.
 */
export const AURA_GPU_STREAMS: unique symbol = Symbol.for("aura3d.physicsFx.gpuStreams") as never;

/** A display buffer a WebGPU solver writes (`GpuDisplayBuffer` from `@aura3d/physics`). */
export interface AuraSimGpuBuffer { readonly native: object; readonly byteLength: number; readonly producer: object }

/** What a driver stores under {@link AURA_GPU_STREAMS}; mirrors `RenderItemGpuStreams` plus MPM's draw count. */
export interface AuraSimGpuStreams {
  readonly vertex?: AuraSimGpuBuffer;
  readonly instanceMatrices?: AuraSimGpuBuffer;
  readonly instanceColors?: AuraSimGpuBuffer;
  /** Live instance count (MPM particles drawn as instanced spheres). */
  readonly instanceCount?: number;
  readonly onBind?: () => void;
}

/** Set (or clear with `undefined`) the GPU streams of a node handle. */
export function setHandleGpuStreams(handle: AuraRuntimeNodeHandle | undefined, streams: AuraSimGpuStreams | undefined): void {
  if (!handle) return;
  const record = handle as unknown as Record<symbol, unknown>;
  if (streams) record[AURA_GPU_STREAMS] = streams;
  else if (record[AURA_GPU_STREAMS] !== undefined) delete record[AURA_GPU_STREAMS];
}

/** Read the GPU streams of a node handle. */
export function handleGpuStreams(handle: unknown): AuraSimGpuStreams | undefined {
  return handle && typeof handle === "object" ? (handle as Record<symbol, AuraSimGpuStreams | undefined>)[AURA_GPU_STREAMS] : undefined;
}

/**
 * Same-frame display evidence of one driver. `solvedStep` / `solvedFrame` are the solver step and app frame of the
 * latest solve; `renderedStep` / `renderedFrame` are the solver step whose data the renderer bound and the app frame it
 * bound it in. On WebGPU with GPU display both pairs are equal every frame (no lag); `mode` says which path drew.
 */
export interface AuraSimDisplayStats {
  mode: "gpu" | "cpu";
  solvedStep: number;
  solvedFrame: number;
  renderedStep: number;
  renderedFrame: number;
  /** Renderer binds of the GPU streams (forward draws). */
  binds: number;
}

/** The slice of the app's physics world a driver collides against. */
export interface AuraSimColliderWorld {
  colliders(): readonly Collider[];
  getBody(id: number): RigidBody | undefined;
}

/** Per-frame context the app core passes to each mounted driver. */
export interface AuraSimFrameContext {
  readonly dt: number;
  readonly handle: AuraRuntimeNodeHandle;
  /** The app's runtime node registry (drivers that own several nodes look their parts up here). */
  readonly nodes: { get(id: string): AuraRuntimeNodeHandle | undefined };
  /** The app's Rapier world if one exists (never created on the driver's behalf). */
  readonly world: AuraSimColliderWorld | undefined;
  readonly backend: string;
  /** Native `GPUDevice` while the app renders with WebGPU. */
  readonly gpuDevice: unknown;
  /** Record a diagnostic once per code and app (`app.diagnostics().warnings`). */
  warn(code: string, message: string): void;
}

export interface AuraSimDriver {
  readonly kind: string;
  frame(context: AuraSimFrameContext): void;
}

/**
 * Rapier coupling options shared by the physics-FX builders.
 *
 * - `collide` (default `true`): particles, rope nodes, cloth/deformable vertices and fragment corners are pushed
 *   out of every non-sensor collider of the app's physics world (static, kinematic and dynamic bodies, all shapes)
 *   each frame, with the inward velocity removed.
 * - `twoWay` (default `false`): each correction against a dynamic body also applies the opposite impulse to that
 *   body at the contact point (`particleMass` times the removed velocity), so sims push crates around.
 * - `particleMass` (default per builder, kg): mass per particle / vertex / node used for the two-way impulse.
 */
export interface AuraSimCouplingOptions {
  readonly collide?: boolean;
  readonly twoWay?: boolean;
  readonly particleMass?: number;
}

/** Options every physics-FX builder accepts for the app-loop integration. */
export interface AuraSimDriveOptions {
  /**
   * Step the solver from the app loop (default `true`). A builder `step(dt)` call made during a frame (for example
   * from `app.onFrame`) replaces that frame's automatic step, so existing code that steps manually is not stepped twice.
   * With `false` the solver only advances on `step(dt)`; the rendered node still follows it every frame.
   */
  readonly autoStep?: boolean;
  readonly coupling?: AuraSimCouplingOptions;
}

let nextSimId = 0;
/** Default runtime id for a builder node that the author did not give one. */
export function defaultSimRuntimeId(kind: string): string {
  nextSimId += 1;
  return `aura-sim-${kind}-${nextSimId}`;
}

/** Attach a driver to a node object (enumerable symbol: survives builder `.position()` copies and snapshot spreads, never serialised). */
export function attachSimDriver<T extends object>(node: T, driver: AuraSimDriver): T {
  (node as Record<symbol, unknown>)[AURA_SIM_DRIVER] = driver;
  return node;
}

/** Read a node's driver, if any. */
export function simDriverOf(node: unknown): AuraSimDriver | undefined {
  if (!node || typeof node !== "object") return undefined;
  const value = (node as Record<symbol, unknown>)[AURA_SIM_DRIVER];
  return value && typeof (value as AuraSimDriver).frame === "function" ? value as AuraSimDriver : undefined;
}

/* ------------------------------------------------------------------------- */
/* Node world transform (translation, rotation, uniform scale)               */
/* ------------------------------------------------------------------------- */

export interface SimTransform { readonly p: AuraVec3; readonly q: readonly [number, number, number, number]; readonly s: number; readonly identity: boolean }
const IDENTITY: SimTransform = { p: [0, 0, 0], q: [0, 0, 0, 1], s: 1, identity: true };

function handleTransform(handle: AuraRuntimeNodeHandle): SimTransform {
  const h = handle as AuraRuntimeNodeHandle & { getWorldPosition?(): AuraVec3; getWorldQuaternion?(): readonly number[]; getWorldScale?(): AuraVec3 };
  if (typeof h.getWorldPosition !== "function" || typeof h.getWorldQuaternion !== "function" || typeof h.getWorldScale !== "function") return IDENTITY;
  try {
    const p = h.getWorldPosition(), q = h.getWorldQuaternion(), sv = h.getWorldScale();
    const s = (Math.abs(sv[0]) + Math.abs(sv[1]) + Math.abs(sv[2])) / 3;
    if (![...p, ...q, s].every(Number.isFinite) || s <= 0) return IDENTITY;
    const identity = p[0] === 0 && p[1] === 0 && p[2] === 0 && Math.abs(q[3]!) === 1 && s === 1;
    return { p, q: [q[0]!, q[1]!, q[2]!, q[3]!], s, identity };
  } catch {
    return IDENTITY;
  }
}

function rotate(q: readonly [number, number, number, number], x: number, y: number, z: number, out: number[]): void {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
}

/* ------------------------------------------------------------------------- */
/* Collision against Rapier colliders                                        */
/* ------------------------------------------------------------------------- */

interface ActiveCollider { readonly collider: Collider; readonly body: RigidBody; readonly min: AuraVec3; readonly max: AuraVec3 }

/** Result of one collision pass, for tests and stats. */
export interface AuraSimCollisionStats { readonly colliders: number; readonly contacts: number }


export interface SimPointSet {
  /** Local-space xyz positions (mutated in place). */
  readonly positions: Float32Array;
  readonly count: number;
  /** Local-space velocities to correct (inward normal component removed). */
  readonly velocities?: Float32Array;
  /** Verlet previous positions to correct instead of velocities. */
  readonly previous?: Float32Array;
  /** Per-point inverse mass; `0` (pinned) points are never moved. */
  readonly inverseMass?: Float32Array;
  /** Collision radius in local units. */
  readonly radius: number;
  /** Velocity units per position delta for the two-way impulse when only `previous` exists (1/dt). */
  readonly velocityScale?: number;
}

const tmpA = [0, 0, 0], tmpB = [0, 0, 0];

/**
 * Push every point out of every overlapping non-sensor collider. Returns the number of corrected points.
 * Positions are in the node's local space; `transform` maps them to world space.
 */
export function collidePointSet(set: SimPointSet, world: AuraSimColliderWorld | undefined, transform: SimTransform, coupling: Required<AuraSimCouplingOptions>, dt: number): AuraSimCollisionStats {
  if (!world || !coupling.collide || set.count === 0) return { colliders: 0, contacts: 0 };
  const all = world.colliders();
  if (all.length === 0) return { colliders: 0, contacts: 0 };
  const { positions, count } = set;
  const s = transform.s, q = transform.q, p = transform.p;
  const inv: readonly [number, number, number, number] = [-q[0], -q[1], -q[2], q[3]];
  // World AABB of the point set (expanded by the radius).
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const worldPos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    if (transform.identity) { tmpA[0] = positions[o]!; tmpA[1] = positions[o + 1]!; tmpA[2] = positions[o + 2]!; }
    else { rotate(q, positions[o]! * s, positions[o + 1]! * s, positions[o + 2]! * s, tmpA); tmpA[0] += p[0]; tmpA[1] += p[1]; tmpA[2] += p[2]; }
    worldPos[o] = tmpA[0]!; worldPos[o + 1] = tmpA[1]!; worldPos[o + 2] = tmpA[2]!;
    if (tmpA[0]! < minX) minX = tmpA[0]!; if (tmpA[0]! > maxX) maxX = tmpA[0]!;
    if (tmpA[1]! < minY) minY = tmpA[1]!; if (tmpA[1]! > maxY) maxY = tmpA[1]!;
    if (tmpA[2]! < minZ) minZ = tmpA[2]!; if (tmpA[2]! > maxZ) maxZ = tmpA[2]!;
  }
  const radius = set.radius * s;
  minX -= radius; minY -= radius; minZ -= radius; maxX += radius; maxY += radius; maxZ += radius;
  const active: ActiveCollider[] = [];
  for (const collider of all) {
    if (collider.sensor) continue;
    const body = world.getBody(collider.bodyId);
    if (!body) continue;
    const b = collider.bounds(body.position, body.rotation);
    if (b.min[0] > maxX || b.max[0] < minX || b.min[1] > maxY || b.max[1] < minY || b.min[2] > maxZ || b.max[2] < minZ) continue;
    active.push({ collider, body, min: b.min, max: b.max });
  }
  if (active.length === 0) return { colliders: 0, contacts: 0 };
  let contacts = 0;
  const point: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    if (set.inverseMass && set.inverseMass[i] === 0) continue;
    const o = i * 3;
    point[0] = worldPos[o]!; point[1] = worldPos[o + 1]!; point[2] = worldPos[o + 2]!;
    let moved = false;
    for (const entry of active) {
      if (point[0] + radius < entry.min[0] || point[0] - radius > entry.max[0] || point[1] + radius < entry.min[1] || point[1] - radius > entry.max[1] || point[2] + radius < entry.min[2] || point[2] - radius > entry.max[2]) continue;
      const hit = nativeProjectPointOutOfCollider(point, radius, entry.collider, entry.body);
      if (!hit) continue;
      point[0] = hit.position[0]; point[1] = hit.position[1]; point[2] = hit.position[2];
      moved = true;
      contacts += 1;
      // Normal in local space.
      rotate(inv, hit.normal[0], hit.normal[1], hit.normal[2], tmpB);
      const nx = tmpB[0]!, ny = tmpB[1]!, nz = tmpB[2]!;
      let removed = 0;
      if (set.velocities) {
        const v = set.velocities;
        const vn = v[o]! * nx + v[o + 1]! * ny + v[o + 2]! * nz;
        if (vn < 0) { v[o] = v[o]! - vn * nx; v[o + 1] = v[o + 1]! - vn * ny; v[o + 2] = v[o + 2]! - vn * nz; removed = -vn * s; }
      }
      if (coupling.twoWay && entry.body.type === "dynamic") {
        // Reaction: the body receives the momentum the point lost (at least the penetration-resolving share).
        const share = Math.max(removed, set.velocities ? 0 : (hit.depth / Math.max(dt, 1e-4)));
        if (share > 0) {
          const j = coupling.particleMass * share;
          entry.body.applyImpulseAtPoint([-hit.normal[0] * j, -hit.normal[1] * j, -hit.normal[2] * j], hit.position);
        }
      }
    }
    if (!moved) continue;
    // Back to local space.
    let lx = point[0], ly = point[1], lz = point[2];
    if (!transform.identity) {
      rotate(inv, point[0] - p[0], point[1] - p[1], point[2] - p[2], tmpA);
      lx = tmpA[0]! / s; ly = tmpA[1]! / s; lz = tmpA[2]! / s;
    }
    if (set.previous) {
      // Verlet: keep tangential motion, drop the motion into the surface.
      const prev = set.previous;
      const dx = lx - positions[o]!, dy = ly - positions[o + 1]!, dz = lz - positions[o + 2]!;
      const dl = Math.hypot(dx, dy, dz);
      let vx = positions[o]! - prev[o]!, vy = positions[o + 1]! - prev[o + 1]!, vz = positions[o + 2]! - prev[o + 2]!;
      if (dl > 0) {
        const nx = dx / dl, ny = dy / dl, nz = dz / dl, vn = vx * nx + vy * ny + vz * nz;
        if (vn < 0) { vx -= vn * nx; vy -= vn * ny; vz -= vn * nz; }
      }
      prev[o] = lx - vx; prev[o + 1] = ly - vy; prev[o + 2] = lz - vz;
    }
    positions[o] = lx; positions[o + 1] = ly; positions[o + 2] = lz;
  }
  return { colliders: active.length, contacts };
}

export function resolveCoupling(options: AuraSimCouplingOptions | undefined, defaultMass: number): Required<AuraSimCouplingOptions> {
  const mass = options?.particleMass ?? defaultMass;
  if (!Number.isFinite(mass) || mass < 0) throw new RangeError("coupling.particleMass must be a finite non-negative number.");
  return { collide: options?.collide !== false, twoWay: options?.twoWay === true, particleMass: mass };
}

/* ------------------------------------------------------------------------- */
/* Analytic colliders for GPU contact passes                                 */
/* ------------------------------------------------------------------------- */

/** One world collider in a solver's local space: the shapes a compute shader projects out of in closed form. */
export interface AuraSimAnalyticCollider {
  readonly shape: "sphere" | "box" | "capsule";
  readonly position: AuraVec3;
  readonly rotation: readonly [number, number, number, number];
  /** sphere: radius; box: half extents; capsule (local Y axis): radius, half height. */
  readonly dimensions: AuraVec3;
}

/** The app's solid colliders as analytic shapes in the space of `transform`, or `undefined` when one has no closed form. */
export function analyticColliders(world: AuraSimColliderWorld | undefined, transform: SimTransform, limit: number): AuraSimAnalyticCollider[] | undefined {
  const out: AuraSimAnalyticCollider[] = [];
  if (!world) return out;
  const q = transform.q, inv: readonly [number, number, number, number] = [-q[0], -q[1], -q[2], q[3]], k = 1 / (transform.s || 1);
  for (const collider of world.colliders()) {
    if (collider.sensor) continue;
    const body = world.getBody(collider.bodyId);
    if (!body) continue;
    const shape = collider.shape;
    const dimensions: AuraVec3 | undefined = shape.kind === "sphere" ? [shape.radius * k, 0, 0]
      : shape.kind === "box" ? [shape.halfExtents[0] * k, shape.halfExtents[1] * k, shape.halfExtents[2] * k]
      : shape.kind === "capsule" ? [shape.radius * k, shape.halfHeight * k, 0] : undefined;
    if (!dimensions || out.length === limit) return undefined;
    rotate(inv, body.position[0] - transform.p[0], body.position[1] - transform.p[1], body.position[2] - transform.p[2], tmpA);
    const r = body.rotation, [ax, ay, az, aw] = inv;
    out.push({
      shape: shape.kind as AuraSimAnalyticCollider["shape"],
      position: [tmpA[0]! * k, tmpA[1]! * k, tmpA[2]! * k],
      rotation: [aw * r[0] + ax * r[3] + ay * r[2] - az * r[1], aw * r[1] - ax * r[2] + ay * r[3] + az * r[0],
        aw * r[2] + ax * r[1] - ay * r[0] + az * r[3], aw * r[3] - ax * r[0] - ay * r[1] - az * r[2]],
      dimensions
    });
  }
  return out;
}

/** World-space velocities of a body: linear in units per second, angular in rad/s. */
export interface AuraSimBodyVelocity { readonly linear: AuraVec3; readonly angular: AuraVec3 }

/** An analytic collider with its surface motion and Coulomb friction, in the solver's local space. */
export interface AuraSimMovingCollider extends AuraSimAnalyticCollider {
  readonly linearVelocity: AuraVec3;
  readonly angularVelocity: AuraVec3;
  readonly friction: number;
}

const ZERO3: AuraVec3 = [0, 0, 0];
const AT_REST: AuraSimBodyVelocity = { linear: ZERO3, angular: ZERO3 };

/**
 * The app's solid colliders that reach `domain` (the solver's bounds, in the space of `transform`), split into the ones
 * a solver resolves itself and the rest. `analytic` holds at most `limit` spheres, boxes and capsules; `complete` is
 * `false` when a collider in the domain has no closed form or did not fit, so the particle pass is still needed.
 * Sensors and colliders whose bounds miss the domain are ignored. Dynamic bodies move at their own velocity, static ones
 * are at rest, and `kinematicVelocity` supplies the motion of kinematic ones (at rest without it).
 */
export function splitAnalyticColliders(
  world: AuraSimColliderWorld | undefined,
  transform: SimTransform,
  limit: number,
  domain: { readonly min: AuraVec3; readonly max: AuraVec3 },
  kinematicVelocity?: (body: RigidBody) => AuraSimBodyVelocity
): { readonly analytic: AuraSimMovingCollider[]; readonly complete: boolean } {
  const analytic: AuraSimMovingCollider[] = [];
  if (!world) return { analytic, complete: true };
  const { p, q, s } = transform, k = 1 / (s || 1);
  const inv: readonly [number, number, number, number] = [-q[0], -q[1], -q[2], q[3]];
  // World AABB of the domain box: centre and the summed absolute extents of its rotated axes.
  const half = [0, 1, 2].map((a) => (domain.max[a]! - domain.min[a]!) * 0.5 * s);
  const centre = [0, 0, 0], axis = [0, 0, 0], reach = [0, 0, 0];
  rotate(q, (domain.min[0] + domain.max[0]) * 0.5 * s, (domain.min[1] + domain.max[1]) * 0.5 * s, (domain.min[2] + domain.max[2]) * 0.5 * s, centre);
  for (let a = 0; a < 3; a++) {
    rotate(q, a === 0 ? half[0]! : 0, a === 1 ? half[1]! : 0, a === 2 ? half[2]! : 0, axis);
    for (let c = 0; c < 3; c++) reach[c] = reach[c]! + Math.abs(axis[c]!);
  }
  const misses = (bounds: { readonly min: AuraVec3; readonly max: AuraVec3 }): boolean =>
    p.some((origin, c) => bounds.min[c]! > origin + centre[c]! + reach[c]! || bounds.max[c]! < origin + centre[c]! - reach[c]!);

  let complete = true;
  for (const collider of world.colliders()) {
    if (collider.sensor) continue;
    const body = world.getBody(collider.bodyId);
    if (!body || misses(collider.bounds(body.position, body.rotation))) continue;
    const shape = analytic.length < limit ? analyticColliders({ colliders: () => [collider], getBody: () => body }, transform, 1)?.[0] : undefined;
    if (!shape) { complete = false; continue; }
    const velocity: AuraSimBodyVelocity = body.type === "dynamic" ? { linear: body.velocity, angular: body.angularVelocity }
      : body.type === "kinematic" ? kinematicVelocity?.(body) ?? AT_REST : AT_REST;
    rotate(inv, velocity.linear[0] * k, velocity.linear[1] * k, velocity.linear[2] * k, tmpA);
    rotate(inv, velocity.angular[0], velocity.angular[1], velocity.angular[2], tmpB);
    analytic.push({
      ...shape,
      linearVelocity: [tmpA[0]!, tmpA[1]!, tmpA[2]!],
      angularVelocity: [tmpB[0]!, tmpB[1]!, tmpB[2]!],
      friction: collider.material.friction
    });
  }
  return { analytic, complete };
}

interface KinematicPose { readonly position: AuraVec3; readonly rotation: readonly [number, number, number, number]; readonly velocity: AuraSimBodyVelocity }

/**
 * World-space velocities of kinematic bodies from their pose change between app frames: games place such bodies directly,
 * so their own `velocity` is not reliable. A body seen for the first time, or one that jumped, is at rest.
 */
export class KinematicVelocityTracker {
  private poses = new Map<number, KinematicPose>();

  /** Record this frame's poses. Moves longer than `maxMove` (world units) count as teleports. */
  sample(world: AuraSimColliderWorld | undefined, dt: number, maxMove: number): void {
    const next = new Map<number, KinematicPose>();
    for (const collider of world?.colliders() ?? []) {
      const body = world?.getBody(collider.bodyId);
      if (!body || body.type !== "kinematic" || next.has(body.id)) continue;
      const position: AuraVec3 = [body.position[0], body.position[1], body.position[2]];
      const rotation = [body.rotation[0], body.rotation[1], body.rotation[2], body.rotation[3]] as const;
      const last = this.poses.get(body.id);
      let velocity = AT_REST;
      if (last && dt > 0) {
        const move: AuraVec3 = [position[0] - last.position[0], position[1] - last.position[1], position[2] - last.position[2]];
        if (Math.hypot(move[0], move[1], move[2]) <= maxMove) {
          velocity = { linear: [move[0] / dt, move[1] / dt, move[2] / dt], angular: angularVelocityBetween(last.rotation, rotation, dt) };
        }
      }
      next.set(body.id, { position, rotation, velocity });
    }
    this.poses = next;
  }

  /** Velocity of a body over the latest sampled frame. */
  velocityOf(body: RigidBody): AuraSimBodyVelocity { return this.poses.get(body.id)?.velocity ?? AT_REST; }
}

/** Angular velocity (rad/s) that turns unit quaternion `a` into `b` in `dt` along the shorter arc. */
function angularVelocityBetween(a: readonly [number, number, number, number], b: readonly [number, number, number, number], dt: number): AuraVec3 {
  // b * conjugate(a)
  const x = -b[3] * a[0] + b[0] * a[3] - b[1] * a[2] + b[2] * a[1];
  const y = -b[3] * a[1] + b[0] * a[2] + b[1] * a[3] - b[2] * a[0];
  const z = -b[3] * a[2] - b[0] * a[1] + b[1] * a[0] + b[2] * a[3];
  const w = b[3] * a[3] + b[0] * a[0] + b[1] * a[1] + b[2] * a[2];
  const sin = Math.hypot(x, y, z);
  if (sin < 1e-9) return ZERO3;
  const k = (2 * Math.atan2(sin, Math.abs(w)) * (w < 0 ? -1 : 1)) / (sin * dt);
  return [x * k, y * k, z * k];
}

/* ------------------------------------------------------------------------- */
/* GPU solver binding (WebGPU compute with a CPU fallback)                   */
/* ------------------------------------------------------------------------- */

/** The surface the GPU solvers (`GpuAvbdSolver`, `MlsMpmSolver`, `NeuralDeformableSolver`) share. */
export interface GpuSolverLike {
  readonly backend: "webgpu" | "cpu";
  readonly gpuFallbackReason?: string | undefined;
  readonly gpuReadbacksLanded?: number;
  attachWebGpuDevice(device: never): boolean;
  detachWebGpuDevice?(): void;
  markCpuStateDirty?(): void;
  setSolverBudget?(budget: never): void;
  /** Budget `setSolverBudget` changes, read back. */
  readonly solverBudget?: Readonly<Record<string, number>>;
  /** Step whose result the solver's GPU display buffers hold (`-1` when none). */
  readonly gpuDisplayStep?: number;
}

/**
 * Attaches a GPU solver to the app's WebGPU device and keeps it there, or runs it on the CPU at `cpuBudget` with a
 * visible diagnostic: on WebGL2 (`PHYSICS_FX_CPU_FALLBACK`), when the device lacks a needed API or fails
 * (`PHYSICS_FX_GPU_FALLBACK`, carrying the solver's `gpuFallbackReason`). CPU-side collision edits on a GPU solver are
 * applied only on frames where a readback landed, followed by `markCpuStateDirty()`, so they never discard GPU work.
 */
export class GpuSolverBinding {
  private attachedDevice: unknown;
  private readonly failedDevices = new WeakSet<object>();
  private cpuBudgetApplied = false;
  /** The solver's own budget from before `cpuBudget` replaced it. */
  private ownBudget: Record<string, number> | undefined;
  private lastLanded = -1;
  /** "webgpu" while the solver runs on the GPU, otherwise "cpu". */
  get mode(): "webgpu" | "cpu" { return this.solver.backend; }
  /** Readbacks landed so far (0 on the CPU path). */
  get landed(): number { return this.solver.gpuReadbacksLanded ?? 0; }
  /** Step held by the solver's GPU display buffers, `-1` when it has none. */
  get displayStep(): number { return this.solver.backend === "webgpu" ? this.solver.gpuDisplayStep ?? -1 : -1; }

  constructor(
    private readonly solver: GpuSolverLike,
    private readonly kind: string,
    private readonly cpuBudget: Record<string, number> | undefined,
    private readonly describeCpu: () => string,
    private readonly allowGpu = true
  ) {}

  prepare(context: AuraSimFrameContext, warnOnce: (code: string, message: string) => void): void {
    if (context.backend === "pending") return;
    const device = this.allowGpu && context.backend === "webgpu" ? context.gpuDevice : undefined;
    if (this.attachedDevice !== undefined && this.attachedDevice !== device) {
      try { this.solver.detachWebGpuDevice?.(); } catch { /* the device is already gone */ }
      this.attachedDevice = undefined;
    }
    if (device && typeof device === "object" && this.attachedDevice === undefined && !this.failedDevices.has(device)) {
      let attached = false;
      try { attached = this.solver.attachWebGpuDevice(device as never); } catch (error) { attached = false; void error; }
      if (attached && this.solver.backend === "webgpu") {
        this.attachedDevice = device;
        this.lastLanded = this.solver.gpuReadbacksLanded ?? 0;
        this.restoreBudget();
        return;
      }
      this.failedDevices.add(device);
      warnOnce("PHYSICS_FX_GPU_FALLBACK", `${this.kind} could not run on the WebGPU device (${this.solver.gpuFallbackReason ?? "attach failed"}); it runs on the CPU: ${this.describeCpu()}.`);
    }
    if (this.attachedDevice !== undefined && this.solver.backend !== "webgpu") {
      // The solver detached itself after a GPU error or device loss.
      this.failedDevices.add(this.attachedDevice as object);
      this.attachedDevice = undefined;
      warnOnce("PHYSICS_FX_GPU_FALLBACK", `${this.kind} left the GPU (${this.solver.gpuFallbackReason ?? "device error"}); it runs on the CPU: ${this.describeCpu()}.`);
    }
    if (this.solver.backend !== "webgpu" && !this.cpuBudgetApplied) {
      this.cpuBudgetApplied = true;
      if (this.cpuBudget && typeof this.solver.setSolverBudget === "function") {
        const own = this.solver.solverBudget;
        this.ownBudget = own && Object.fromEntries(Object.keys(this.cpuBudget).filter((key) => own[key] !== undefined).map((key) => [key, own[key]!]));
        this.solver.setSolverBudget(this.cpuBudget as never);
      }
      if (context.backend !== "webgpu" && this.allowGpu) {
        warnOnce("PHYSICS_FX_CPU_FALLBACK", `${this.kind} uses WebGPU compute; on ${context.backend} it runs the same model on the CPU at a lower budget: ${this.describeCpu()}.`);
      }
    }
  }

  /**
   * The device can arrive after a frame already ran on the CPU (or come back after a loss), so the lower CPU budget must
   * not stay on the GPU. A budget the app set in the meantime is kept.
   */
  private restoreBudget(): void {
    const own = this.ownBudget, now = this.solver.solverBudget, cpu = this.cpuBudget;
    this.cpuBudgetApplied = false;
    this.ownBudget = undefined;
    if (!own || !now || !cpu) return;
    const untouched = Object.fromEntries(Object.entries(own).filter(([key]) => now[key] === cpu[key]));
    if (Object.keys(untouched).length > 0) this.solver.setSolverBudget?.(untouched as never);
  }

  /** Whether CPU-side edits (collision projection) may touch the solver state this frame. */
  allowCpuEdit(): boolean {
    if (this.solver.backend !== "webgpu") return true;
    const landed = this.solver.gpuReadbacksLanded ?? 0;
    if (landed === this.lastLanded) return false;
    this.lastLanded = landed;
    return true;
  }

  afterCpuEdit(): void {
    if (this.solver.backend === "webgpu") this.solver.markCpuStateDirty?.();
  }
}

/* ------------------------------------------------------------------------- */
/* Driver base                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Shared step bookkeeping. `manualStep` is what a builder's `step(dt)` calls: it steps the solver, collides with the
 * last world the app loop reported, and marks the node dirty. `frame` (app loop) auto-steps unless a manual step
 * happened since the previous frame, then publishes to the handle when dirty.
 */
export abstract class SimDriverBase<TStats> implements AuraSimDriver {
  abstract readonly kind: string;
  protected readonly autoStep: boolean;
  protected readonly coupling: Required<AuraSimCouplingOptions>;
  private manualSinceFrame = false;
  protected dirty = true;
  protected lastWorld: AuraSimColliderWorld | undefined;
  protected lastTransform: SimTransform = IDENTITY;
  private readonly reported = new Set<string>();
  /** Collision stats of the latest step (for tests and diagnostics). */
  lastCollision: AuraSimCollisionStats = { colliders: 0, contacts: 0 };
  /** Number of app-loop frames that published this sim to its node. */
  published = 0;
  /** Set by GPU-backed drivers. */
  protected gpu: GpuSolverBinding | undefined;
  /** Same-frame display evidence (see {@link AuraSimDisplayStats}). */
  readonly display: AuraSimDisplayStats = { mode: "cpu", solvedStep: -1, solvedFrame: -1, renderedStep: -1, renderedFrame: -1, binds: 0 };
  /** App-loop frames seen by this driver. */
  protected frameIndex = 0;
  private lastCpuPublishLanded = -1;
  /** Stable bind hook for GPU streams: records which solver step the renderer drew in which frame. */
  protected readonly onGpuBind = (): void => {
    this.display.renderedStep = this.gpu?.displayStep ?? -1;
    this.display.renderedFrame = this.frameIndex;
    this.display.binds += 1;
  };

  private recordSolve(stats: TStats): void {
    const step = (stats as { readonly step?: unknown } | undefined)?.step;
    if (typeof step === "number") this.display.solvedStep = step;
    this.display.solvedFrame = this.frameIndex;
  }

  /** CPU-side publish (for queries) on a GPU-displayed sim: only when a readback landed since the last one. */
  protected cpuPublishDue(): boolean {
    const landed = this.gpu?.landed ?? 0;
    if (landed === this.lastCpuPublishLanded) return false;
    this.lastCpuPublishLanded = landed;
    return true;
  }

  /** Mark a CPU-path publish: the drawn data is the step just solved. */
  protected recordCpuDisplay(): void {
    this.display.mode = "cpu";
    this.display.renderedStep = this.display.solvedStep;
    this.display.renderedFrame = this.frameIndex;
    this.lastCpuPublishLanded = -1;
  }

  constructor(options: AuraSimDriveOptions | undefined, defaultParticleMass: number) {
    this.autoStep = options?.autoStep !== false;
    this.coupling = resolveCoupling(options?.coupling, defaultParticleMass);
  }

  protected abstract advance(dt: number): TStats;
  protected abstract collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats;
  protected abstract publish(handle: AuraRuntimeNodeHandle, context: AuraSimFrameContext): void;
  /** Backend hook (GPU attach / budget) called before stepping each frame. */
  protected prepare(context: AuraSimFrameContext): void {
    this.gpu?.prepare(context, (code, message) => this.warnOnce(context, code, message));
  }

  /** True when the GPU step itself keeps the sim out of every collider, so the CPU edit (and its rewind) is not needed. */
  protected gpuCollides(_world: AuraSimColliderWorld | undefined, _transform: SimTransform): boolean { return false; }

  private collideGated(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): void {
    if (this.gpu?.mode === "webgpu" && this.gpuCollides(world, transform)) return;
    if (this.gpu && !this.gpu.allowCpuEdit()) return;
    this.lastCollision = this.collide(world, transform, dt);
    if (this.lastCollision.contacts > 0) this.gpu?.afterCpuEdit();
  }

  /** Mark the sim changed outside a step (emit, impulse, explosion) so the next frame republishes it. */
  markDirty(): void { this.dirty = true; }

  manualStep(dt: number): TStats {
    this.manualSinceFrame = true;
    const stats = this.advance(dt);
    this.recordSolve(stats);
    this.collideGated(this.lastWorld, this.lastTransform, dt);
    this.dirty = true;
    return stats;
  }

  frame(context: AuraSimFrameContext): void {
    this.frameIndex += 1;
    this.lastWorld = context.world;
    this.lastTransform = handleTransform(context.handle);
    this.prepare(context);
    if (this.autoStep && !this.manualSinceFrame && context.dt > 0) {
      this.recordSolve(this.advance(context.dt));
      this.collideGated(context.world, this.lastTransform, context.dt);
      this.dirty = true;
    }
    if (this.manualSinceFrame) this.display.solvedFrame = this.frameIndex;
    this.manualSinceFrame = false;
    if (!this.dirty) return;
    try {
      this.publish(context.handle, context);
      this.dirty = false;
      this.published += 1;
    } catch (error) {
      const code = (error as { code?: string } | undefined)?.code ?? (error instanceof Error ? error.message.split(":")[0] : "");
      // A stream whose renderer resources are not mounted yet is retried on the next frame.
      if (code === "POINT_STREAM_NOT_MOUNTED") return;
      this.warnOnce(context, "PHYSICS_FX_PUBLISH_FAILED", `${this.kind} could not update its rendered node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  protected warnOnce(context: AuraSimFrameContext, code: string, message: string): void {
    if (this.reported.has(code)) return;
    this.reported.add(code);
    context.warn(code, message);
  }
}

/* ------------------------------------------------------------------------- */
/* Particle sims (PBF fluids, MLS-MPM)                                       */
/* ------------------------------------------------------------------------- */

export interface ParticleSolverLike<TStats> {
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly count: number;
  /** Material id per particle, for a solver that mixes materials. */
  readonly materialIds?: Uint8Array;
  step(dt: number): TStats;
  /** WebGPU solvers with same-frame display (MLS-MPM): per-particle instance matrices and colours of the latest step. */
  gpuDisplayBuffers?(): { readonly matrices: AuraSimGpuBuffer; readonly colors: AuraSimGpuBuffer; readonly count: number } | undefined;
}

export interface ParticleLook {
  /** Linear RGB base colour. */
  readonly base: readonly [number, number, number];
  /** Linear RGB colour at `foamSpeed` and above (white water, glints). */
  readonly fast: readonly [number, number, number];
  readonly foamSpeed: number;
  readonly alpha: number;
  /** Colour ramp per material id; ids without an entry use `base` and `fast`. */
  readonly palette?: readonly { readonly base: readonly [number, number, number]; readonly fast: readonly [number, number, number] }[];
}

/** Steps a particle solver and streams its live particles into a `points.stream` node, coloured by speed. */
export class ParticleSimDriver<TStats> extends SimDriverBase<TStats> {
  readonly kind: string;
  private colors: Float32Array;

  constructor(kind: string, readonly solver: ParticleSolverLike<TStats>, private readonly radius: number, private readonly look: ParticleLook, capacity: number, options: AuraSimDriveOptions | undefined, defaultParticleMass: number) {
    super(options, defaultParticleMass);
    this.kind = kind;
    this.colors = new Float32Array(capacity * 4);
  }

  protected advance(dt: number): TStats { return this.solver.step(dt); }

  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    return collidePointSet({ positions: this.solver.positions, velocities: this.solver.velocities, count: this.solver.count, radius: this.radius }, world, transform, this.coupling, dt);
  }

  protected publish(handle: AuraRuntimeNodeHandle): void {
    // WebGPU same-frame display: the points node draws the solver's packed instance buffers (unit spheres scaled to the
    // particle size) directly; the CPU stream is not written, so no readback reaches the screen.
    const gpu = this.gpu?.mode === "webgpu" ? this.solver.gpuDisplayBuffers?.() : undefined;
    if (gpu) {
      setHandleGpuStreams(handle, { instanceMatrices: gpu.matrices, instanceColors: gpu.colors, instanceCount: gpu.count, onBind: this.onGpuBind });
      this.display.mode = "gpu";
      return;
    }
    setHandleGpuStreams(handle, undefined);
    this.recordCpuDisplay();
    const stream = pointStreamOf(handle);
    const count = Math.min(this.solver.count, stream.capacity);
    if (count === 0) { stream.setDrawCount(0); return; }
    const v = this.solver.velocities, c = this.colors, look = this.look;
    const ids = look.palette && this.solver.materialIds;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const { base, fast } = (ids && look.palette?.[ids[i]!]) || look;
      const speed = Math.hypot(v[o]!, v[o + 1]!, v[o + 2]!);
      const t = Math.min(1, speed / look.foamSpeed);
      const k = t * t * (3 - 2 * t);
      const ci = i * 4;
      c[ci] = base[0] + (fast[0] - base[0]) * k;
      c[ci + 1] = base[1] + (fast[1] - base[1]) * k;
      c[ci + 2] = base[2] + (fast[2] - base[2]) * k;
      c[ci + 3] = look.alpha;
    }
    stream.write(this.solver.positions, { count, colors: c.subarray(0, count * 4) });
  }
}

/* ------------------------------------------------------------------------- */
/* Deforming meshes (cloth, deformable, rope)                                */
/* ------------------------------------------------------------------------- */

export interface MeshFrame {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs?: Float32Array;
  readonly indices: Uint32Array | Uint16Array;
}

/**
 * Publishes a deforming mesh: `updateAttribute("position" | "normal")` (in-place dirty-range upload) while the vertex
 * count and index buffer are unchanged, `setGeometry` when the topology changes.
 */
/** Area-weighted vertex normals for an indexed triangle mesh, written into `out`. */
export function recomputeVertexNormals(positions: Float32Array, indices: ArrayLike<number>, out: Float32Array): void {
  out.fill(0);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const abx = positions[b]! - positions[a]!, aby = positions[b + 1]! - positions[a + 1]!, abz = positions[b + 2]! - positions[a + 2]!;
    const acx = positions[c]! - positions[a]!, acy = positions[c + 1]! - positions[a + 1]!, acz = positions[c + 2]! - positions[a + 2]!;
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    for (const v of [a, b, c]) { out[v] = out[v]! + nx; out[v + 1] = out[v + 1]! + ny; out[v + 2] = out[v + 2]! + nz; }
  }
  for (let o = 0; o < out.length; o += 3) {
    const l = Math.hypot(out[o]!, out[o + 1]!, out[o + 2]!);
    if (l > 1e-12) { out[o] = out[o]! / l; out[o + 1] = out[o + 1]! / l; out[o + 2] = out[o + 2]! / l; } else { out[o + 1] = 1; }
  }
}

export abstract class MeshSimDriver<TStats> extends SimDriverBase<TStats> {
  private publishedVertexCount = -1;
  private publishedIndices: Uint32Array | Uint16Array | undefined;
  private publishedIndexLength = -1;
  /** `setGeometry` calls (topology changes) and `updateAttribute` frames, for tests. */
  topologyPublishes = 0;
  attributePublishes = 0;

  protected abstract meshFrame(): MeshFrame;
  /** WebGPU same-frame display: the interleaved vertex buffer of the latest GPU step, when the solver packs one. */
  protected gpuVertexStream(): AuraSimGpuBuffer | undefined { return undefined; }
  private gpuVertexRecord: { readonly buffer: AuraSimGpuBuffer; readonly streams: AuraSimGpuStreams } | undefined;

  protected publish(handle: AuraRuntimeNodeHandle): void {
    const vertex = this.gpu?.mode === "webgpu" ? this.gpuVertexStream() : undefined;
    if (vertex) {
      // The draw binds the solver's vertex buffer (solved this frame); the CPU geometry follows landed readbacks only, for
      // bounds, queries and topology (tears republish indices with setGeometry).
      if (this.gpuVertexRecord?.buffer !== vertex) this.gpuVertexRecord = { buffer: vertex, streams: { vertex, onBind: this.onGpuBind } };
      setHandleGpuStreams(handle, this.gpuVertexRecord.streams);
      this.display.mode = "gpu";
      if (this.cpuPublishDue()) this.publishCpuMesh(handle);
      return;
    }
    setHandleGpuStreams(handle, undefined);
    this.recordCpuDisplay();
    this.publishCpuMesh(handle);
  }

  private publishCpuMesh(handle: AuraRuntimeNodeHandle): void {
    const mesh = this.meshFrame();
    const vertexCount = mesh.positions.length / 3;
    const sameTopology = vertexCount === this.publishedVertexCount && mesh.indices === this.publishedIndices && mesh.indices.length === this.publishedIndexLength;
    const h = handle as AuraRuntimeNodeHandle & {
      updateAttribute?(name: string, update: { readonly array: Float32Array; readonly offset?: number; readonly skipBoundsRefresh?: boolean }): unknown;
      setGeometry?(spec: { readonly positions: Float32Array; readonly normals?: Float32Array; readonly uvs?: Float32Array; readonly indices?: Uint32Array | Uint16Array }): unknown;
    };
    if (!sameTopology && this.publishedVertexCount !== -1) {
      if (typeof h.setGeometry !== "function") throw new Error("the node handle cannot replace geometry");
      h.setGeometry({ positions: mesh.positions.slice(), normals: mesh.normals.slice(), ...(mesh.uvs ? { uvs: mesh.uvs.slice() } : {}), indices: mesh.indices.slice() });
      this.topologyPublishes += 1;
    } else {
      if (typeof h.updateAttribute !== "function") throw new Error("the node handle cannot update vertex attributes");
      h.updateAttribute("position", { array: mesh.positions });
      h.updateAttribute("normal", { array: mesh.normals, skipBoundsRefresh: true });
      this.attributePublishes += 1;
    }
    this.publishedVertexCount = vertexCount;
    this.publishedIndices = mesh.indices;
    this.publishedIndexLength = mesh.indices.length;
  }

  /** The first publish compares against the geometry the builder emitted. */
  protected seedPublished(mesh: MeshFrame): void {
    this.publishedVertexCount = mesh.positions.length / 3;
    this.publishedIndices = mesh.indices;
    this.publishedIndexLength = mesh.indices.length;
  }
}

/* ------------------------------------------------------------------------- */
/* Rigid fragments (AVBD destructible, GPU AVBD)                             */
/* ------------------------------------------------------------------------- */

export interface RigidFragmentLike {
  readonly isStatic: boolean;
  readonly halfExtents: readonly [number, number, number];
  readonly position: [number, number, number];
  readonly rotation: [number, number, number, number];
  readonly velocity: [number, number, number];
}

/** Column-major T·R·S for a box of full size `2 * halfExtents` (instanced unit box). */
export function writeFragmentMatrix(body: RigidFragmentLike, out: Float32Array, o: number): void {
  const [x, y, z, w] = body.rotation;
  const n = Math.hypot(x, y, z, w) || 1;
  const qx = x / n, qy = y / n, qz = z / n, qw = w / n;
  const sx = body.halfExtents[0] * 2, sy = body.halfExtents[1] * 2, sz = body.halfExtents[2] * 2;
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  out[o] = (1 - 2 * (yy + zz)) * sx; out[o + 1] = 2 * (xy + wz) * sx; out[o + 2] = 2 * (xz - wy) * sx; out[o + 3] = 0;
  out[o + 4] = 2 * (xy - wz) * sy; out[o + 5] = (1 - 2 * (xx + zz)) * sy; out[o + 6] = 2 * (yz + wx) * sy; out[o + 7] = 0;
  out[o + 8] = 2 * (xz + wy) * sz; out[o + 9] = 2 * (yz - wx) * sz; out[o + 10] = (1 - 2 * (xx + yy)) * sz; out[o + 11] = 0;
  out[o + 12] = body.position[0]; out[o + 13] = body.position[1]; out[o + 14] = body.position[2]; out[o + 15] = 1;
}

const CORNERS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]
];

/**
 * Collide rigid boxes (centre + 8 corners) against the app's colliders: the deepest correction translates the body
 * and its inward velocity is removed. Returns the number of corrected bodies.
 */
export function collideFragments(bodies: readonly RigidFragmentLike[], world: AuraSimColliderWorld | undefined, transform: SimTransform, coupling: Required<AuraSimCouplingOptions>, dt: number): AuraSimCollisionStats & { readonly moved: number } {
  if (!world || !coupling.collide || bodies.length === 0) return { colliders: 0, contacts: 0, moved: 0 };
  const dynamic = bodies.filter((b) => !b.isStatic);
  if (dynamic.length === 0) return { colliders: 0, contacts: 0, moved: 0 };
  const points = new Float32Array(dynamic.length * CORNERS.length * 3);
  const corner = [0, 0, 0];
  dynamic.forEach((b, bi) => {
    CORNERS.forEach((c, ci) => {
      rotate(b.rotation, c[0] * b.halfExtents[0], c[1] * b.halfExtents[1], c[2] * b.halfExtents[2], corner);
      const o = (bi * CORNERS.length + ci) * 3;
      points[o] = b.position[0] + corner[0]!; points[o + 1] = b.position[1] + corner[1]!; points[o + 2] = b.position[2] + corner[2]!;
    });
  });
  const before = points.slice();
  const velocities = new Float32Array(points.length);
  dynamic.forEach((b, bi) => {
    for (let ci = 0; ci < CORNERS.length; ci++) { const o = (bi * CORNERS.length + ci) * 3; velocities[o] = b.velocity[0]; velocities[o + 1] = b.velocity[1]; velocities[o + 2] = b.velocity[2]; }
  });
  const stats = collidePointSet({ positions: points, velocities, count: points.length / 3, radius: 0 }, world, transform, coupling, dt);
  if (stats.contacts === 0) return { ...stats, moved: 0 };
  let moved = 0;
  dynamic.forEach((b, bi) => {
    let best = 0, bx = 0, by = 0, bz = 0, bci = -1;
    for (let ci = 0; ci < CORNERS.length; ci++) {
      const o = (bi * CORNERS.length + ci) * 3;
      const dx = points[o]! - before[o]!, dy = points[o + 1]! - before[o + 1]!, dz = points[o + 2]! - before[o + 2]!;
      const d = dx * dx + dy * dy + dz * dz;
      if (d > best) { best = d; bx = dx; by = dy; bz = dz; bci = ci; }
    }
    if (bci < 0) return;
    b.position[0] += bx; b.position[1] += by; b.position[2] += bz;
    const o = (bi * CORNERS.length + bci) * 3;
    b.velocity[0] = velocities[o]!; b.velocity[1] = velocities[o + 1]!; b.velocity[2] = velocities[o + 2]!;
    moved += 1;
  });
  return { ...stats, moved };
}

/** Steps an AVBD structure and streams every fragment's pose into an instanced unit-box node. */
export class FragmentSimDriver<TStats> extends SimDriverBase<TStats> {
  readonly kind: string;
  private readonly matrices: Float32Array;

  constructor(kind: string, readonly solver: { readonly bodies: readonly RigidFragmentLike[]; step(dt: number): TStats }, options: AuraSimDriveOptions | undefined, defaultParticleMass: number) {
    super(options, defaultParticleMass);
    this.kind = kind;
    this.matrices = new Float32Array(solver.bodies.length * 16);
  }

  protected advance(dt: number): TStats { return this.solver.step(dt); }

  protected collide(world: AuraSimColliderWorld | undefined, transform: SimTransform, dt: number): AuraSimCollisionStats {
    return collideFragments(this.solver.bodies, world, transform, this.coupling, dt);
  }

  protected publish(handle: AuraRuntimeNodeHandle, _context: AuraSimFrameContext): void {
    this.recordCpuDisplay();
    const bodies = this.solver.bodies;
    for (let i = 0; i < bodies.length; i++) writeFragmentMatrix(bodies[i]!, this.matrices, i * 16);
    const h = handle as AuraRuntimeNodeHandle & { setInstanceMatrices?(matrices: Float32Array, count: number): unknown };
    if (typeof h.setInstanceMatrices !== "function") throw new Error("the node handle cannot take instance matrices");
    h.setInstanceMatrices(this.matrices, bodies.length);
  }
}

/** Linear RGB from a hex colour string (#rgb / #rrggbb). */
export function hexToLinear(hex: string): [number, number, number] {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  const toLinear = (c: number): number => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return [toLinear((n >> 16) & 255), toLinear((n >> 8) & 255), toLinear(n & 255)];
}
