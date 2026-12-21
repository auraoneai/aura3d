/**
 * FBX constraint evaluation used by the FBX importer to bake Aim, Parent,
 * Position, Rotation and Scale constraints into node transforms. All values
 * are in the FBX document's own space and units; the importer's root node
 * applies the unit and axis conversion afterwards, so constrained results stay
 * consistent with unconstrained nodes.
 *
 * Matrices are column-major 4x4 arrays, quaternions are `[x, y, z, w]`.
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/** A node's local transform, matching a glTF node's TRS fields. */
export interface LocalTRS {
  readonly translation: Vec3;
  readonly rotation: Quat;
  readonly scale: Vec3;
}

/** The constraint kinds that map to baked node motion. */
export type FBXConstraintKind = "aim" | "parent" | "position" | "rotation" | "scale" | "ik" | "retarget";

export interface FBXConstraintSource {
  readonly id: string;
  /** Relative weight, 0..1. */
  readonly weight: number;
  /** Parent constraints: source-space offset. Computed from the rest pose when the file has none. */
  readonly offsetTranslation?: Vec3;
  readonly offsetRotation?: Quat;
}

export interface FBXConstraintSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: FBXConstraintKind;
  readonly constrained: string;
  readonly sources: readonly FBXConstraintSource[];
  /** Overall constraint weight, 0..1; blends between the unconstrained and constrained pose. */
  readonly weight: number;
  readonly affectTranslation: readonly [boolean, boolean, boolean];
  readonly affectRotation: readonly [boolean, boolean, boolean];
  readonly affectScale: readonly [boolean, boolean, boolean];
  /** Position constraint offset (world). */
  readonly offsetTranslation: Vec3;
  /** Rotation and Aim constraint offset, applied after the constrained rotation. */
  readonly offsetRotation: Quat;
  readonly aimVector: Vec3;
  readonly upVector: Vec3;
  /** 0 scene up, 1 object up, 2 object rotation up, 3 vector, 4 none. */
  readonly worldUpType: number;
  readonly worldUpVector: Vec3;
  /** The document's scene up axis in FBX space, used by world-up type 0. */
  readonly sceneUp?: Vec3;
  readonly worldUpObject?: string;
  /** Character (HumanIK) FK retarget of one target bone from `sources[0]`, the matching source bone. */
  readonly retarget?: FBXRetarget;
  /** Single-chain IK: the solved joints and solver settings. The effector is `sources[0]`. */
  readonly ik?: FBXIKChain;
}

/**
 * One slot of an FBX Character: the source bone's world rotation change from its bind pose is applied to the
 * target bone's bind world rotation (`R_t = R_s(t) * R_s0^-1 * R_t0`), which maps the motion into the target's own
 * bone frame regardless of how the two skeletons orient their bones. The Hips slot also carries translation: the
 * source hips' world displacement from bind, scaled by `hipsScale` (target leg length / source leg length), is
 * added to the target hips' bind position.
 */
export interface FBXRetarget {
  readonly slot: string;
  /** Bind (rest) world matrices in FBX document space. */
  readonly sourceBind: readonly number[];
  readonly targetBind: readonly number[];
  readonly hipsScale?: number;
}

/**
 * FbxConstraintSingleChainIK. `chain` lists the joints from the first joint down to the end joint; every joint
 * but the end joint is rotated so the end joint reaches the effector. The rotate-plane solver ("rp") keeps the
 * chain in the plane through the root, the effector and the pole vector, then turns it by `twist` degrees about
 * the root-to-effector axis; the single-chain solver ("sc") keeps the plane of the current pose.
 */
export interface FBXIKChain {
  readonly chain: readonly string[];
  readonly solver: "rp" | "sc";
  /** World-space pole direction from the first joint when there is no pole object. */
  readonly poleVector: Vec3;
  /** Pole object: the pole direction is from the first joint to this node. */
  readonly poleObject?: string;
  readonly twist: number;
}

export const IDENTITY_MATRIX: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function multiplyMatrix(a: readonly number[], b: readonly number[]): number[] {
  const out = Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

export function multiplyQuaternion(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
}

const conjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

function normalizeQuat(q: Quat): Quat {
  const l = Math.hypot(...q);
  return l > 1e-20 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

function normalizeVec(v: Vec3): Vec3 | undefined {
  const l = Math.hypot(...v);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : undefined;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function rotateVector(q: Quat, v: Vec3): Vec3 {
  const r = multiplyQuaternion(multiplyQuaternion(q, [v[0], v[1], v[2], 0]), conjugate(q));
  return [r[0], r[1], r[2]];
}

export function composeMatrix(t: LocalTRS): number[] {
  const [x, y, z, w] = t.rotation; const [sx, sy, sz] = t.scale;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t.translation[0], t.translation[1], t.translation[2], 1
  ];
}

/** Rotation matrix columns (orthonormal) to quaternion. */
function quaternionFromBasis(m: readonly number[]): Quat {
  // m is a column-major 3x3 stored as [c0x,c0y,c0z,c1x,...].
  const m00 = m[0]!, m10 = m[1]!, m20 = m[2]!, m01 = m[3]!, m11 = m[4]!, m21 = m[5]!, m02 = m[6]!, m12 = m[7]!, m22 = m[8]!;
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return normalizeQuat(q);
}

/** Decompose an affine matrix without shear into TRS. A negative determinant flips X scale. */
export function decomposeMatrix(m: readonly number[]): LocalTRS {
  const columns = [0, 1, 2].map(c => [m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!] as Vec3);
  const scale = columns.map(c => Math.hypot(...c)) as Vec3;
  const det = dot(columns[0]!, cross(columns[1]!, columns[2]!));
  if (det < 0) scale[0] = -scale[0];
  const basis = columns.flatMap((c, i) => c.map(v => (Math.abs(scale[i]!) > 1e-20 ? v / scale[i]! : 0)));
  return { translation: [m[12]!, m[13]!, m[14]!], rotation: quaternionFromBasis(basis), scale };
}

export function invertMatrix(matrix: readonly number[]): number[] {
  const rows = Array.from({ length: 4 }, (_, r) => [...Array.from({ length: 4 }, (_, c) => matrix[c * 4 + r]!), ...Array.from({ length: 4 }, (_, c) => Number(c === r))]);
  for (let col = 0; col < 4; col++) {
    let pivot = col; for (let r = col + 1; r < 4; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    if (Math.abs(rows[pivot]![col]!) < 1e-14) throw new Error("FBX_CONSTRAINT_SINGULAR: constraint parent transform is singular");
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!]; const d = rows[col]![col]!;
    for (let c = 0; c < 8; c++) rows[col]![c]! /= d;
    for (let r = 0; r < 4; r++) if (r !== col) { const f = rows[r]![col]!; for (let c = 0; c < 8; c++) rows[r]![c]! -= f * rows[col]![c]!; }
  }
  return Array.from({ length: 16 }, (_, i) => rows[i % 4]![4 + Math.floor(i / 4)]!);
}

export function slerpQuaternion(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const qb: Quat = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
  d = Math.abs(d);
  if (d > 0.9995) return normalizeQuat([a[0] + (qb[0] - a[0]) * t, a[1] + (qb[1] - a[1]) * t, a[2] + (qb[2] - a[2]) * t, a[3] + (qb[3] - a[3]) * t]);
  const theta = Math.acos(Math.min(1, d)), s = Math.sin(theta);
  const w1 = Math.sin((1 - t) * theta) / s, w2 = Math.sin(t * theta) / s;
  return [a[0] * w1 + qb[0] * w2, a[1] * w1 + qb[1] * w2, a[2] * w1 + qb[2] * w2, a[3] * w1 + qb[3] * w2];
}

/** Weighted quaternion average (sign-aligned normalized sum); exact for one source, close for nearby rotations. */
function averageQuaternion(entries: ReadonlyArray<{ q: Quat; w: number }>): Quat {
  const sum: Quat = [0, 0, 0, 0]; const first = entries[0]!.q;
  for (const { q, w } of entries) {
    const s = q[0] * first[0] + q[1] * first[1] + q[2] * first[2] + q[3] * first[3] < 0 ? -w : w;
    for (let i = 0; i < 4; i++) sum[i]! += q[i]! * s;
  }
  return normalizeQuat(sum);
}

/** Shortest rotation taking unit vector `from` onto unit vector `to`. */
function rotationBetween(from: Vec3, to: Vec3): Quat {
  const d = dot(from, to);
  if (d < -0.999999) {
    const axis = normalizeVec(cross([1, 0, 0], from)) ?? normalizeVec(cross([0, 1, 0], from))!;
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(from, to);
  return normalizeQuat([c[0], c[1], c[2], 1 + d]);
}

/** FBX eEulerXYZ angles (radians) of a quaternion, R = Rz * Ry * Rx. */
export function eulerXYZ(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  const sy = Math.max(-1, Math.min(1, 2 * (w * y - x * z)));
  return [Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)), Math.asin(sy), Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))];
}
export function quaternionXYZ(e: Vec3): Quat {
  const h = e.map(v => v / 2), [cx, cy, cz] = h.map(Math.cos) as Vec3, [sx, sy, sz] = h.map(Math.sin) as Vec3;
  return [sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz];
}

function axisAngle(axis: Vec3, angle: number): Quat {
  const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}
/** Shortest rotation taking unit `from` to unit `to`. */
function shortestArc(from: Vec3, to: Vec3): Quat { return rotationBetween(from, to); }
/** Rotation about unit `axis` that takes the perpendicular unit `from` to the perpendicular unit `to`. */
function rotationAbout(axis: Vec3, from: Vec3, to: Vec3): Quat {
  const angle = Math.atan2(dot(axis, cross(from, to)), dot(from, to));
  return axisAngle(axis, angle);
}

/** Rotation that maps local `aim` onto world `direction` and local `up` toward world `upHint`. */
export function aimRotation(aim: Vec3, up: Vec3, direction: Vec3, upHint: Vec3 | undefined): Quat {
  const a = normalizeVec(aim) ?? [1, 0, 0];
  const d = normalizeVec(direction);
  if (!d) return [0, 0, 0, 1];
  const align = rotationBetween(a, d);
  if (!upHint) return align;
  // Orthonormal local and world frames, then R = W * L^T.
  const localUp = normalizeVec(cross(cross(a, up), a));
  const worldUp = normalizeVec(cross(cross(d, upHint), d));
  if (!localUp || !worldUp) return align;
  const localSide = cross(a, localUp), worldSide = cross(d, worldUp);
  const L = [a, localUp, localSide], W = [d, worldUp, worldSide];
  const m = Array<number>(9).fill(0);
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) {
    let v = 0; for (let k = 0; k < 3; k++) v += W[k]![row]! * L[k]![col]!;
    m[col * 3 + row] = v;
  }
  return quaternionFromBasis(m);
}

export interface PoseEvaluator {
  /** Local TRS after constraints at `time`. */
  local(id: string, time: number): LocalTRS;
  /** World matrix (FBX document space) after constraints at `time`. */
  world(id: string, time: number): number[];
  /** Ids whose pose can change the constrained result of `id` (sources, world-up objects, ancestors, recursively). */
  dependencies(id: string): Set<string>;
}

/**
 * Evaluate node poses with constraints applied. `baseLocal` returns a node's
 * unconstrained local transform; `parentOf` returns its parent model id.
 * Constraint chains are evaluated recursively; a cycle throws
 * `FBX_CONSTRAINT_CYCLE`.
 */
export function createPoseEvaluator(
  parentOf: (id: string) => string | undefined,
  baseLocal: (id: string, time: number) => LocalTRS,
  constraints: ReadonlyMap<string, FBXConstraintSpec>
): PoseEvaluator {
  const localCache = new Map<string, LocalTRS>(), worldCache = new Map<string, number[]>();
  const active = new Set<string>();
  const parentOffsets = new Map<string, { t: Vec3; r: Quat }>();
  const key = (id: string, time: number) => `${time}|${id}`;
  const store = <T>(cache: Map<string, T>, k: string, value: T): T => {
    if (cache.size > 8192) cache.clear();
    cache.set(k, value); return value;
  };

  const parentWorld = (id: string, time: number): number[] => {
    const parent = parentOf(id);
    return parent === undefined ? [...IDENTITY_MATRIX] : world(parent, time);
  };
  function world(id: string, time: number): number[] {
    const k = key(id, time);
    const hit = worldCache.get(k); if (hit) return hit;
    return store(worldCache, k, multiplyMatrix(parentWorld(id, time), composeMatrix(local(id, time))));
  }
  function unconstrainedWorld(id: string, time: number): number[] {
    return multiplyMatrix(parentWorld(id, time), composeMatrix(baseLocal(id, time)));
  }
  function local(id: string, time: number): LocalTRS {
    const k = key(id, time);
    const hit = localCache.get(k); if (hit) return hit;
    const spec = constraints.get(id);
    const base = baseLocal(id, time);
    if (!spec) return store(localCache, k, base);
    if (spec.ik) {
      if (active.has(spec.id)) throw new Error(`FBX_CONSTRAINT_CYCLE: constraint ${spec.name} depends on its own result`);
      active.add(spec.id);
      try {
        const solved = solveChain(spec, time);
        for (const [joint, pose] of solved) store(localCache, key(joint, time), pose);
        return solved.get(id) ?? store(localCache, k, base);
      } finally { active.delete(spec.id); }
    }
    if (active.has(id)) throw new Error(`FBX_CONSTRAINT_CYCLE: constraint ${spec.name} depends on its own result`);
    active.add(id);
    try {
      return store(localCache, k, solve(spec, base, time));
    } finally { active.delete(id); }
  }
  function solve(spec: FBXConstraintSpec, base: LocalTRS, time: number): LocalTRS {
    const total = spec.sources.reduce((s, src) => s + src.weight, 0);
    if (!(total > 0) || !(spec.weight > 0)) return base;
    const pw = parentWorld(spec.constrained, time);
    const inverseParent = invertMatrix(pw);
    const parentPose = decomposeMatrix(pw);
    const toLocalPoint = (p: Vec3): Vec3 => {
      const m = inverseParent;
      return [0, 1, 2].map(r => m[r]! * p[0] + m[4 + r]! * p[1] + m[8 + r]! * p[2] + m[12 + r]!) as Vec3;
    };
    const toLocalRotation = (q: Quat): Quat => normalizeQuat(multiplyQuaternion(conjugate(parentPose.rotation), q));
    const sourceWorlds = spec.sources.map(src => ({ src, m: world(src.id, time), w: src.weight / total }));
    const avgPosition = (entries: ReadonlyArray<{ m: readonly number[]; w: number }>): Vec3 =>
      entries.reduce<Vec3>((acc, { m, w }) => [acc[0] + m[12]! * w, acc[1] + m[13]! * w, acc[2] + m[14]! * w], [0, 0, 0]);
    let translation = base.translation, rotation = base.rotation, scale = base.scale;
    const mask = (from: Vec3, to: Vec3, affect: readonly boolean[]): Vec3 => from.map((v, i) => affect[i] ? to[i]! : v) as Vec3;
    if (spec.kind === "retarget") {
      const r = spec.retarget!, source = world(spec.sources[0]!.id, time);
      const s0 = decomposeMatrix(r.sourceBind), t0 = decomposeMatrix(r.targetBind), st = decomposeMatrix(source);
      const delta = multiplyQuaternion(st.rotation, conjugate(s0.rotation));
      rotation = toLocalRotation(normalizeQuat(multiplyQuaternion(delta, t0.rotation)));
      if (r.hipsScale !== undefined) {
        const k = r.hipsScale;
        translation = toLocalPoint([0, 1, 2].map(i => r.targetBind[12 + i]! + (source[12 + i]! - r.sourceBind[12 + i]!) * k) as Vec3);
      }
    } else if (spec.kind === "position") {
      const p = avgPosition(sourceWorlds);
      translation = mask(base.translation, toLocalPoint([p[0] + spec.offsetTranslation[0], p[1] + spec.offsetTranslation[1], p[2] + spec.offsetTranslation[2]]), spec.affectTranslation);
    } else if (spec.kind === "rotation") {
      const q = averageQuaternion(sourceWorlds.map(({ m, w }) => ({ q: decomposeMatrix(m).rotation, w })));
      rotation = toLocalRotation(multiplyQuaternion(q, spec.offsetRotation));
    } else if (spec.kind === "scale") {
      const s = sourceWorlds.reduce<Vec3>((acc, { m, w }) => { const v = decomposeMatrix(m).scale; return [acc[0] + v[0] * w, acc[1] + v[1] * w, acc[2] + v[2] * w]; }, [0, 0, 0]);
      const local = s.map((v, i) => Math.abs(parentPose.scale[i]!) > 1e-20 ? v / parentPose.scale[i]! : v) as Vec3;
      scale = mask(base.scale, local, spec.affectScale);
    } else if (spec.kind === "parent") {
      const rest = unconstrainedWorld(spec.constrained, 0);
      const targets = sourceWorlds.map(({ src, m, w }) => {
        let offset = src.offsetTranslation && src.offsetRotation ? { t: src.offsetTranslation, r: src.offsetRotation } : parentOffsets.get(`${spec.id}|${src.id}`);
        if (!offset) {
          // No authored offset: keep the rest-pose relationship (maintain offset).
          const relative = decomposeMatrix(multiplyMatrix(invertMatrix(world(src.id, 0)), rest));
          offset = { t: relative.translation, r: relative.rotation };
          parentOffsets.set(`${spec.id}|${src.id}`, offset);
        }
        const target = multiplyMatrix(m, composeMatrix({ translation: offset.t, rotation: offset.r, scale: [1, 1, 1] }));
        return { m: target, w };
      });
      translation = mask(base.translation, toLocalPoint(avgPosition(targets)), spec.affectTranslation);
      rotation = toLocalRotation(averageQuaternion(targets.map(({ m, w }) => ({ q: decomposeMatrix(m).rotation, w }))));
    } else {
      const position = unconstrainedWorld(spec.constrained, time);
      const p: Vec3 = [position[12]!, position[13]!, position[14]!];
      const target = avgPosition(sourceWorlds);
      let upHint: Vec3 | undefined;
      if (spec.worldUpType === 0) upHint = spec.sceneUp ?? [0, 1, 0];
      else if (spec.worldUpType === 3) upHint = spec.worldUpVector;
      else if ((spec.worldUpType === 1 || spec.worldUpType === 2) && spec.worldUpObject) {
        const up = world(spec.worldUpObject, time);
        upHint = spec.worldUpType === 1
          ? [up[12]! - p[0], up[13]! - p[1], up[14]! - p[2]]
          : rotateVector(decomposeMatrix(up).rotation, spec.worldUpVector);
      } else if (spec.worldUpType === 1 || spec.worldUpType === 2) upHint = spec.sceneUp ?? [0, 1, 0];
      const q = aimRotation(spec.aimVector, spec.upVector, [target[0] - p[0], target[1] - p[1], target[2] - p[2]], upHint);
      rotation = toLocalRotation(multiplyQuaternion(q, spec.offsetRotation));
    }
    if ((spec.kind === "rotation" || spec.kind === "parent" || spec.kind === "aim") && !spec.affectRotation.every(Boolean)) {
      // Per-axis masks act on the FBX XYZ Euler angles of the local rotation, as in the FBX SDK.
      if (!spec.affectRotation.some(Boolean)) rotation = base.rotation;
      else {
        const solved = eulerXYZ(rotation), kept = eulerXYZ(base.rotation);
        rotation = quaternionXYZ(solved.map((v, i) => (spec.affectRotation[i] ? v : kept[i]!)) as Vec3);
      }
    }
    const w = Math.min(1, spec.weight);
    if (w < 1) {
      translation = translation.map((v, i) => base.translation[i]! + (v - base.translation[i]!) * w) as Vec3;
      scale = scale.map((v, i) => base.scale[i]! + (v - base.scale[i]!) * w) as Vec3;
      rotation = slerpQuaternion(base.rotation, rotation, w);
    }
    return { translation, rotation, scale };
  }
  /** Solve a single-chain IK constraint at `time`; returns the new local transform of each rotated joint. */
  function solveChain(spec: FBXConstraintSpec, time: number): Map<string, LocalTRS> {
    const ik = spec.ik!, chain = ik.chain;
    const bases = chain.map(id => baseLocal(id, time));
    const result = new Map<string, LocalTRS>();
    const total = spec.sources.reduce((sum, src) => sum + src.weight, 0);
    if (!(total > 0) || !(spec.weight > 0)) { chain.slice(0, -1).forEach((id, i) => result.set(id, bases[i]!)); return result; }
    const rootParent = parentWorld(chain[0]!, time);
    // Forward kinematics of the unsolved chain.
    const worlds: number[][] = [];
    bases.forEach((b, i) => worlds.push(multiplyMatrix(i ? worlds[i - 1]! : rootParent, composeMatrix(b))));
    const pos = (m: readonly number[]): Vec3 => [m[12]!, m[13]!, m[14]!];
    const points = worlds.map(pos);
    const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1], p[2] - points[i]![2]));
    const reach = lengths.reduce((a, b) => a + b, 0);
    const target = spec.sources.reduce<Vec3>((acc, src) => { const m = world(src.id, time); const w = src.weight / total; return [acc[0] + m[12]! * w, acc[1] + m[13]! * w, acc[2] + m[14]! * w]; }, [0, 0, 0]);
    const root = points[0]!;
    const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const scaleV = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
    let solved = points.map(p => [...p] as Vec3);
    const axis = normalizeVec(sub(target, root));
    // Pole plane for the rotate-plane solver: the chain's bend direction is the pole component perpendicular to the axis.
    const poleDirection = (): Vec3 | undefined => {
      if (ik.solver !== "rp" || !axis) return undefined;
      const raw = ik.poleObject ? sub(pos(world(ik.poleObject, time)), root) : ik.poleVector;
      const perp = sub(raw, scaleV(axis, dot(raw, axis)));
      const unit = normalizeVec(perp);
      return unit && ik.twist ? rotateVector(axisAngle(axis, (ik.twist * Math.PI) / 180), unit) : unit;
    };
    const pole = poleDirection();
    /** Rotate interior joints about the root-target axis so their mean bend lies along `direction`. */
    const alignPlane = (direction: Vec3) => {
      if (!axis || solved.length < 3) return;
      const mean = solved.slice(1, -1).reduce<Vec3>((acc, p) => add(acc, sub(p, root)), [0, 0, 0]);
      const bend = normalizeVec(sub(mean, scaleV(axis, dot(mean, axis))));
      if (!bend) { solved = solved.map((p, i) => (i === 0 || i === solved.length - 1 ? p : add(p, scaleV(direction, 1e-3 * reach)))); return; }
      const q = rotationAbout(axis, bend, direction);
      solved = solved.map(p => add(root, rotateVector(q, sub(p, root))));
    };
    if (pole) alignPlane(pole);
    if (axis && Math.hypot(...sub(target, root)) >= reach) {
      // Out of reach: straighten toward the effector.
      for (let i = 1; i < solved.length; i++) solved[i] = add(solved[i - 1]!, scaleV(axis, lengths[i - 1]!));
    } else if (axis) {
      // FABRIK, anchored at the root.
      for (let iteration = 0; iteration < 64; iteration++) {
        solved[solved.length - 1] = [...target];
        for (let i = solved.length - 2; i >= 0; i--) {
          const d = normalizeVec(sub(solved[i]!, solved[i + 1]!)) ?? [1, 0, 0];
          solved[i] = add(solved[i + 1]!, scaleV(d, lengths[i]!));
        }
        solved[0] = [...root];
        for (let i = 1; i < solved.length; i++) {
          const d = normalizeVec(sub(solved[i]!, solved[i - 1]!)) ?? [1, 0, 0];
          solved[i] = add(solved[i - 1]!, scaleV(d, lengths[i - 1]!));
        }
        if (pole) alignPlane(pole);
        const end = solved[solved.length - 1]!;
        if (Math.hypot(...sub(end, target)) < 1e-9 * Math.max(1, reach)) break;
      }
    }
    // Positions to rotations, top-down: turn each joint by the shortest arc that moves its child onto the solution.
    let parent = rootParent;
    for (let i = 0; i < chain.length - 1; i++) {
      const base = bases[i]!;
      const parentPose = decomposeMatrix(parent);
      const current = multiplyMatrix(parent, composeMatrix(base));
      const child = pos(multiplyMatrix(current, composeMatrix(bases[i + 1]!)));
      const here = pos(current);
      const from = normalizeVec(sub(child, here)), to = normalizeVec(sub(solved[i + 1]!, here));
      const worldRotation = decomposeMatrix(current).rotation;
      const turned = from && to ? multiplyQuaternion(shortestArc(from, to), worldRotation) : worldRotation;
      let rotation = normalizeQuat(multiplyQuaternion(conjugate(parentPose.rotation), turned));
      if (spec.weight < 1) rotation = slerpQuaternion(base.rotation, rotation, spec.weight);
      const local: LocalTRS = { translation: base.translation, rotation, scale: base.scale };
      result.set(chain[i]!, local);
      parent = multiplyMatrix(parent, composeMatrix(local));
    }
    return result;
  }
  function dependencies(id: string): Set<string> {
    const out = new Set<string>();
    const visit = (node: string | undefined) => {
      for (let at = node; at !== undefined && !out.has(at); at = parentOf(at)) {
        out.add(at);
        const spec = constraints.get(at);
        if (spec) { for (const s of spec.sources) visit(s.id); visit(spec.worldUpObject); if (spec.ik) { for (const joint of spec.ik.chain) visit(joint); visit(spec.ik.poleObject); } }
      }
    };
    visit(id);
    return out;
  }
  return { local, world, dependencies };
}
