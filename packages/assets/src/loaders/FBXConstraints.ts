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
export type FBXConstraintKind = "aim" | "parent" | "position" | "rotation" | "scale";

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
    if (spec.kind === "position") {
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
      rotation = spec.affectRotation.some(Boolean) ? rotation : base.rotation;
    }
    const w = Math.min(1, spec.weight);
    if (w < 1) {
      translation = translation.map((v, i) => base.translation[i]! + (v - base.translation[i]!) * w) as Vec3;
      scale = scale.map((v, i) => base.scale[i]! + (v - base.scale[i]!) * w) as Vec3;
      rotation = slerpQuaternion(base.rotation, rotation, w);
    }
    return { translation, rotation, scale };
  }
  function dependencies(id: string): Set<string> {
    const out = new Set<string>();
    const visit = (node: string | undefined) => {
      for (let at = node; at !== undefined && !out.has(at); at = parentOf(at)) {
        out.add(at);
        const spec = constraints.get(at);
        if (spec) { for (const s of spec.sources) visit(s.id); visit(spec.worldUpObject); }
      }
    };
    visit(id);
    return out;
  }
  return { local, world, dependencies };
}
