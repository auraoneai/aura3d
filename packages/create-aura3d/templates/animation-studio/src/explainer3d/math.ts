/**
 * explainer3d/math.ts — pure, engine-free math for the 3D explainer rigs.
 *
 * Everything here is a deterministic function of its inputs (time, seed, params): great-circle
 * arcs, draw-on chunking, column grow easing, exploded offsets, stack layouts, chain-reaction
 * path layout, the physics bake + lerp/slerp sampler, heightfield terrain, camera projection
 * and projected-label boxes. No runtime `@aura3d/*` import, no wall-clock, no `Math.random`.
 */
import type { LabelBurnInInstruction } from "@aura3d/engine";
import type { Explainer3DCameraPose, Label3DBox } from "./types.js";

export type Vec3 = readonly [number, number, number];
export type Q4 = readonly [number, number, number, number];

// ---------------------------------------------------------------------------
// Scalars & easing
// ---------------------------------------------------------------------------
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}
export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Seeded PRNG (mulberry32): identical sequence for an identical seed. */
export function mulberry32(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable 32-bit seed from a string (beat ids). */
export function hashStringSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Vectors & quaternions ([x, y, z, w])
// ---------------------------------------------------------------------------
export function v3add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function v3sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function v3scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function v3dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function v3cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function v3length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function v3normalize(a: Vec3): Vec3 {
  const l = v3length(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
export function v3lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Q4 {
  const n = v3normalize(axis);
  const s = Math.sin(angle / 2);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
}

export function quatFromYaw(yaw: number): Q4 {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

export function quatMultiply(a: Q4, b: Q4): Q4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

/** Rotation taking unit vector `a` onto unit vector `b`. */
export function quatFromUnitVectors(a: Vec3, b: Vec3): Q4 {
  const r = v3dot(a, b) + 1;
  let q: [number, number, number, number];
  if (r < 1e-8) {
    q = Math.abs(a[0]) > Math.abs(a[2]) ? [-a[1], a[0], 0, 0] : [0, -a[2], a[1], 0];
  } else {
    const c = v3cross(a, b);
    q = [c[0], c[1], c[2], r];
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

/** Spherical interpolation along the shortest arc. */
export function quatSlerp(a: Q4, b: Q4, t: number): Q4 {
  let [bx, by, bz, bw] = b;
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let k0: number;
  let k1: number;
  if (cos > 0.9995) {
    k0 = 1 - t;
    k1 = t;
  } else {
    const theta = Math.acos(cos);
    const sin = Math.sin(theta);
    k0 = Math.sin((1 - t) * theta) / sin;
    k1 = Math.sin(t * theta) / sin;
  }
  const x = a[0] * k0 + bx * k1;
  const y = a[1] * k0 + by * k1;
  const z = a[2] * k0 + bz * k1;
  const w = a[3] * k0 + bw * k1;
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

/** Intrinsic XYZ Euler angles (radians) for a quaternion — the engine's `setRotation(x, y, z)` order. */
export function quatToEulerXYZ(q: Q4): Vec3 {
  const [x, y, z, w] = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const ey = Math.asin(clamp(m13, -1, 1));
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-m23, m33), ey, Math.atan2(-m12, m11)];
  return [Math.atan2(m32, m22), ey, 0];
}

/** Euler XYZ rotating local +Y onto `dir` (orients cylinders, discs and unit leader lines). */
export function eulerFromDirection(dir: Vec3): Vec3 {
  return quatToEulerXYZ(quatFromUnitVectors([0, 1, 0], v3normalize(dir)));
}

/** Column-major T·R·S mat4 written into `out` at `offset` (16 floats). */
export function composeMatrixInto(out: Float32Array, offset: number, p: Vec3, q: Q4, s: Vec3 = [1, 1, 1]): void {
  const [x, y, z, w] = q;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  out[offset] = (1 - (yy + zz)) * s[0];
  out[offset + 1] = (xy + wz) * s[0];
  out[offset + 2] = (xz - wy) * s[0];
  out[offset + 3] = 0;
  out[offset + 4] = (xy - wz) * s[1];
  out[offset + 5] = (1 - (xx + zz)) * s[1];
  out[offset + 6] = (yz + wx) * s[1];
  out[offset + 7] = 0;
  out[offset + 8] = (xz + wy) * s[2];
  out[offset + 9] = (yz - wx) * s[2];
  out[offset + 10] = (1 - (xx + yy)) * s[2];
  out[offset + 11] = 0;
  out[offset + 12] = p[0];
  out[offset + 13] = p[1];
  out[offset + 14] = p[2];
  out[offset + 15] = 1;
}

// ---------------------------------------------------------------------------
// Beat timing
// ---------------------------------------------------------------------------
export function beatLocalTime(t: number, startSec: number): number {
  return t - startSec;
}

export function inBeatWindow(t: number, startSec: number, endSec: number, pad: number): boolean {
  return t >= startSec - pad && t <= endSec + pad;
}

// ---------------------------------------------------------------------------
// Globe arcs
// ---------------------------------------------------------------------------
/** Unit vector for `[lon, lat]` degrees: +Y is north, lon 0 faces +Z. */
export function lonLatToUnit(lon: number, lat: number): Vec3 {
  const la = (lat * Math.PI) / 180;
  const lo = (lon * Math.PI) / 180;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
}

/**
 * Great-circle arc between two lon/lat points around a sphere of `radius` (relative to the
 * sphere center), lifted to `radius · (1 + altitude · sin(πs))` so the arc floats above the
 * surface and touches down at both ends. `altitude` is a fraction of the radius.
 */
export function greatCircleArc(
  fromLonLat: readonly [number, number],
  toLonLat: readonly [number, number],
  radius: number,
  altitude: number,
  segments = 64
): Vec3[] {
  const a = lonLatToUnit(fromLonLat[0], fromLonLat[1]);
  const b = lonLatToUnit(toLonLat[0], toLonLat[1]);
  const omega = Math.acos(clamp(v3dot(a, b), -1, 1));
  let axisPerp: Vec3 | undefined;
  if (Math.PI - omega < 1e-6) {
    // Antipodal: every great circle qualifies; pick the one through the north pole side.
    const ref: Vec3 = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    axisPerp = v3normalize(v3sub(ref, v3scale(a, v3dot(ref, a))));
  }
  const n = Math.max(2, Math.floor(segments));
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i += 1) {
    const s = i / n;
    let u: Vec3;
    if (axisPerp) {
      const ang = Math.PI * s;
      u = v3add(v3scale(a, Math.cos(ang)), v3scale(axisPerp, Math.sin(ang)));
    } else if (omega < 1e-9) {
      u = a;
    } else {
      const so = Math.sin(omega);
      u = v3add(v3scale(a, Math.sin((1 - s) * omega) / so), v3scale(b, Math.sin(s * omega) / so));
    }
    out.push(v3scale(v3normalize(u), radius * (1 + altitude * Math.sin(Math.PI * s))));
  }
  return out;
}

/** Split a polyline into `chunks` consecutive pieces sharing endpoints (each ≥ 2 points). */
export function chunkPolyline(points: readonly Vec3[], chunks: number): Vec3[][] {
  const segs = points.length - 1;
  if (segs < 1) return [];
  const k = Math.max(1, Math.min(Math.floor(chunks), segs));
  const out: Vec3[][] = [];
  for (let c = 0; c < k; c += 1) {
    const s0 = Math.floor((c * segs) / k);
    const s1 = Math.floor(((c + 1) * segs) / k);
    out.push(points.slice(s0, s1 + 1));
  }
  return out;
}

/** Number of chunks visible for a draw-on progress in `[0, 1]`. */
export function drawOnCount(progress: number, chunks: number): number {
  const p = clamp01(progress);
  return p <= 0 ? 0 : Math.min(chunks, Math.ceil(p * chunks - 1e-9));
}

/** Staggered draw-on progress for arc `index` of `count` across a beat of `durationSec`. */
export function arcDrawProgress(tLocal: number, index: number, count: number, durationSec: number): number {
  const drawSec = clamp(durationSec * 0.5, 0.6, 2.5);
  const stagger = Math.min(0.35, (durationSec * 0.3) / Math.max(1, count));
  return easeInOutCubic((tLocal - 0.15 - index * stagger) / drawSec);
}

// ---------------------------------------------------------------------------
// Data columns
// ---------------------------------------------------------------------------
/** Grow progress (0..1, ease-out cubic) for column `col` of `cols`, staggered across `growSec`. */
export function columnGrowProgress(tLocal: number, col: number, cols: number, growSec: number): number {
  const g = Math.max(1e-3, growSec);
  const stagger = cols > 1 ? (g * 0.45) / (cols - 1) : 0;
  const each = g * (cols > 1 ? 0.55 : 1);
  return easeOutCubic((tLocal - col * stagger) / each);
}

// ---------------------------------------------------------------------------
// Exploded view
// ---------------------------------------------------------------------------
/** Final offset per part along `axis`: parts spread symmetrically to ±`maxSpread` in order. */
export function explodedOffsets(parts: number, axis: Vec3, maxSpread: number): Vec3[] {
  const a = v3normalize(axis);
  const out: Vec3[] = [];
  for (let i = 0; i < parts; i += 1) {
    const c = parts === 1 ? 1 : (i / (parts - 1)) * 2 - 1;
    out.push(v3scale(a, maxSpread * c));
  }
  return out;
}

/** Staggered explode progress: parts start in order and finish within the first 55 % of the beat. */
export function explodeProgress(tLocal: number, index: number, parts: number, durationSec: number): number {
  const explodeSec = Math.max(0.4, durationSec * 0.55);
  const stagger = parts > 1 ? (explodeSec * 0.4) / (parts - 1) : 0;
  return easeInOutCubic((tLocal - index * stagger) / (explodeSec * 0.6));
}

// ---------------------------------------------------------------------------
// Scale stack
// ---------------------------------------------------------------------------
export type StackLayout = "tower" | "grid" | "pile";

/**
 * Unit centers for `count` units of `unitSize`, resting on y = 0 and centered in x/z.
 * Ordered bottom-up so a reveal grows naturally. `pile` is a seeded, jittered square pyramid.
 */
export function stackLayout(count: number, unitSize: Vec3, layout: StackLayout, seed: number): Vec3[] {
  const [w, h, d] = unitSize;
  const out: Vec3[] = [];
  if (count <= 0) return out;
  if (layout === "grid") {
    const k = Math.ceil(Math.sqrt(count));
    for (let i = 0; i < count; i += 1) {
      const r = Math.floor(i / k);
      const c = i % k;
      out.push([(c - (k - 1) / 2) * w, h / 2, (r - (k - 1) / 2) * d]);
    }
    return out;
  }
  if (layout === "tower") {
    const k = Math.max(1, Math.round(Math.cbrt(count) / 2));
    const perLevel = k * k;
    for (let i = 0; i < count; i += 1) {
      const level = Math.floor(i / perLevel);
      const j = i % perLevel;
      const r = Math.floor(j / k);
      const c = j % k;
      out.push([(c - (k - 1) / 2) * w, (level + 0.5) * h, (r - (k - 1) / 2) * d]);
    }
    return out;
  }
  // pile: smallest base m with Σ j² ≥ count, bottom layer first.
  let m = 1;
  while ((m * (m + 1) * (2 * m + 1)) / 6 < count) m += 1;
  const rnd = mulberry32(seed);
  let placed = 0;
  for (let layer = 0; layer < m && placed < count; layer += 1) {
    const side = m - layer;
    for (let j = 0; j < side * side && placed < count; j += 1) {
      const r = Math.floor(j / side);
      const c = j % side;
      const jx = (rnd() - 0.5) * 0.16 * w;
      const jz = (rnd() - 0.5) * 0.16 * d;
      out.push([(c - (side - 1) / 2) * w + jx, (layer + 0.5) * h, (r - (side - 1) / 2) * d + jz]);
      placed += 1;
    }
  }
  return out;
}

/** Axis-aligned extent of a layout (for camera framing and reference placement). */
export function layoutBounds(points: readonly Vec3[], unitSize: Vec3): { readonly min: Vec3; readonly max: Vec3 } {
  if (points.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, p[k]! - unitSize[k]! / 2);
      max[k] = Math.max(max[k]!, p[k]! + unitSize[k]! / 2);
    }
  }
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/** Units revealed at `tLocal`: eased over the first 70 % of the beat, full count afterwards. */
export function revealCount(tLocal: number, durationSec: number, count: number): number {
  const p = easeInOutCubic(tLocal / Math.max(0.2, durationSec * 0.7));
  return Math.max(0, Math.min(count, Math.ceil(count * p - 1e-9)));
}

// ---------------------------------------------------------------------------
// Chain reaction: layout + bake-then-sample
// ---------------------------------------------------------------------------
export type ChainPath = "line" | "arc" | "spiral";

export interface ChainPiecePose {
  readonly position: Vec3;
  readonly rotation: Q4;
  /** Unit path tangent (direction the piece topples). */
  readonly tangent: Vec3;
}

/**
 * Domino layout along a path. `pieceSize = [width, height, thickness]`; thickness runs along
 * the path; pieces rest on y = 0 (local). A seeded ±0.03 rad yaw jitter makes each seed unique.
 */
export function chainLayout(pieces: number, path: ChainPath, spacing: number, pieceSize: Vec3, seed: number): ChainPiecePose[] {
  const n = Math.max(1, Math.floor(pieces));
  const h = pieceSize[1];
  const rnd = mulberry32(seed);
  const raw: { p: [number, number]; t: [number, number] }[] = [];
  if (path === "line") {
    for (let i = 0; i < n; i += 1) raw.push({ p: [(i - (n - 1) / 2) * spacing, 0], t: [1, 0] });
  } else if (path === "arc") {
    const length = Math.max(spacing, (n - 1) * spacing);
    const radius = length / Math.PI;
    for (let i = 0; i < n; i += 1) {
      const th = n === 1 ? 0 : (Math.PI * i) / (n - 1);
      raw.push({ p: [-radius * Math.cos(th), -radius * Math.sin(th) + radius / 2], t: [Math.sin(th), -Math.cos(th)] });
    }
  } else {
    const ringGap = Math.max(h * 1.3, spacing * 2);
    const b = ringGap / (2 * Math.PI);
    let theta = Math.max(h * 1.2, ringGap) / b;
    for (let i = 0; i < n; i += 1) {
      const r = b * theta;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      // d/dθ (r cos θ, r sin θ) = (b cos θ − r sin θ, b sin θ + r cos θ)
      const tx = b * c - r * s;
      const tz = b * s + r * c;
      const tl = Math.hypot(tx, tz) || 1;
      raw.push({ p: [r * c, r * s], t: [tx / tl, tz / tl] });
      theta += spacing / Math.hypot(r, b);
    }
    // Center the spiral footprint.
    let cx = 0;
    let cz = 0;
    for (const e of raw) {
      cx += e.p[0];
      cz += e.p[1];
    }
    cx /= raw.length;
    cz /= raw.length;
    for (const e of raw) e.p = [e.p[0] - cx, e.p[1] - cz];
  }
  return raw.map((e) => {
    const yaw = Math.atan2(e.t[0], e.t[1]) + (rnd() - 0.5) * 0.06;
    return { position: [e.p[0], h / 2, e.p[1]], rotation: quatFromYaw(yaw), tangent: [e.t[0], 0, e.t[1]] };
  });
}

/** Rigid-body simulation surface the bake drives (engine physics backend in rigs; deterministic doubles in tests). */
export interface RigidBodyStepper {
  readonly bodyCount: number;
  /** Advance by `dt`; `frame` is the 0-based index of the step being taken. */
  step(dt: number, frame: number): void;
  /** Current pose of body `index` (position + `[x, y, z, w]` quaternion). */
  readPose(index: number): { readonly position: Vec3; readonly rotation: Q4 };
}

export interface RigidBodyBake {
  readonly hz: number;
  readonly frameCount: number;
  readonly bodyCount: number;
  readonly durationSec: number;
  /** `frameCount × bodyCount × 3`. */
  readonly positions: Float32Array;
  /** `frameCount × bodyCount × 4` (`[x, y, z, w]`). */
  readonly quaternions: Float32Array;
}

/**
 * Bake a fixed-step simulation into dense transform buffers: frame 0 is the rest pose, then
 * one `stepper.step(1 / hz)` per frame up to `min(durationSec, maxSec)`.
 */
export function bakeRigidBodies(
  stepper: RigidBodyStepper,
  opts: { readonly durationSec: number; readonly hz?: number; readonly maxSec?: number }
): RigidBodyBake {
  const hz = opts.hz ?? 120;
  const durationSec = clamp(opts.durationSec, 0, opts.maxSec ?? 20);
  const frameCount = Math.floor(durationSec * hz + 1e-9) + 1;
  const bodyCount = stepper.bodyCount;
  const positions = new Float32Array(frameCount * bodyCount * 3);
  const quaternions = new Float32Array(frameCount * bodyCount * 4);
  const record = (frame: number): void => {
    for (let b = 0; b < bodyCount; b += 1) {
      const pose = stepper.readPose(b);
      const pi = (frame * bodyCount + b) * 3;
      const qi = (frame * bodyCount + b) * 4;
      positions[pi] = pose.position[0];
      positions[pi + 1] = pose.position[1];
      positions[pi + 2] = pose.position[2];
      quaternions[qi] = pose.rotation[0];
      quaternions[qi + 1] = pose.rotation[1];
      quaternions[qi + 2] = pose.rotation[2];
      quaternions[qi + 3] = pose.rotation[3];
    }
  };
  record(0);
  const dt = 1 / hz;
  for (let f = 1; f < frameCount; f += 1) {
    stepper.step(dt, f - 1);
    record(f);
  }
  return { hz, frameCount, bodyCount, durationSec, positions, quaternions };
}

/** Sample body `index` at bake-local time `tLocal` (lerp position, slerp rotation; clamped). */
export function sampleBake(bake: RigidBodyBake, tLocal: number, index: number): { position: Vec3; rotation: Q4 } {
  const f = clamp(tLocal, 0, bake.durationSec) * bake.hz;
  const f0 = Math.min(bake.frameCount - 1, Math.floor(f));
  const f1 = Math.min(bake.frameCount - 1, f0 + 1);
  const a = f - f0;
  const p0 = (f0 * bake.bodyCount + index) * 3;
  const p1 = (f1 * bake.bodyCount + index) * 3;
  const q0 = (f0 * bake.bodyCount + index) * 4;
  const q1 = (f1 * bake.bodyCount + index) * 4;
  const P = bake.positions;
  const Q = bake.quaternions;
  return {
    position: [lerp(P[p0]!, P[p1]!, a), lerp(P[p0 + 1]!, P[p1 + 1]!, a), lerp(P[p0 + 2]!, P[p1 + 2]!, a)],
    rotation: quatSlerp([Q[q0]!, Q[q0 + 1]!, Q[q0 + 2]!, Q[q0 + 3]!], [Q[q1]!, Q[q1 + 1]!, Q[q1 + 2]!, Q[q1 + 3]!], a)
  };
}

/** FNV-1a over the raw bytes of one or more float buffers (bake determinism fingerprint). */
export function hashFloat32(...buffers: readonly Float32Array[]): string {
  let h = 2166136261;
  for (const buf of buffers) {
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    for (let i = 0; i < bytes.length; i += 1) {
      h ^= bytes[i]!;
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------------------
// Monument type (engine `text3D` extruded bitmap glyphs: 5×7 cells, cell = size / 7)
// ---------------------------------------------------------------------------
export const MONUMENT_SUPPORTED_RE = /^[A-Za-z0-9 .\-]+$/;

/** World extents of `text3D(text, { size })` before any scaling (left-aligned, baseline y = 0). */
export function monumentTextExtents(text: string, size: number): { readonly width: number; readonly height: number } {
  const spacing = size * 0.14;
  let width = 0;
  for (const ch of text) width += ch === " " ? size * 0.5 + spacing : (size / 7) * 5 + spacing;
  return { width: Math.max(0, width - spacing), height: size };
}

/** Rise progress for `monument-type`: eased scale-up/rise over `riseSec`. */
export function monumentRise(tLocal: number, riseSec: number): number {
  return easeOutCubic(tLocal / Math.max(0.05, riseSec));
}

// ---------------------------------------------------------------------------
// Cutaway
// ---------------------------------------------------------------------------
/** Plane `[a, b, c, d]` keeping points with `n·(x − anchor) + offset ≥ 0`. */
export function cutawayPlane(normal: Vec3, anchor: Vec3, offset: number): readonly [number, number, number, number] {
  const n = v3normalize(normal);
  return [n[0], n[1], n[2], offset - v3dot(n, anchor)];
}

/** Clip-plane offset at `tLocal`: eased from `fromOffset` to `toOffset` over the first 60 % of the beat. */
export function cutawayOffset(tLocal: number, durationSec: number, fromOffset: number, toOffset: number): number {
  return lerp(fromOffset, toOffset, easeInOutCubic(tLocal / Math.max(0.2, durationSec * 0.6)));
}

// ---------------------------------------------------------------------------
// Terrain route
// ---------------------------------------------------------------------------
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const h = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed | 0, 2147483647);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  return lerp(lerp(h(xi, yi), h(xi + 1, yi), sx), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), sx), sy);
}

/** Seeded fbm relief, normalized to `0..1`, `res × res` row-major (row = v, column = u). */
export function proceduralHeightGrid(res: number, seed: number): Float32Array {
  const out = new Float32Array(res * res);
  for (let r = 0; r < res; r += 1) {
    for (let c = 0; c < res; c += 1) {
      const u = c / (res - 1);
      const v = r / (res - 1);
      let amp = 1;
      let freq = 3;
      let sum = 0;
      for (let o = 0; o < 5; o += 1) {
        sum += valueNoise(u * freq, v * freq, seed + o * 7919) * amp;
        amp *= 0.5;
        freq *= 2;
      }
      // Ridge bias so the relief reads as terrain rather than noise.
      const ridge = 1 - Math.abs(Math.sin((u * 1.3 + v * 0.7) * Math.PI));
      out[r * res + c] = sum * 0.75 + ridge * 0.25;
    }
  }
  return normalizeGrid(out);
}

/** Min/max normalize a grid into `0..1` (flat grids become 0). */
export function normalizeGrid(grid: Float32Array): Float32Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < grid.length; i += 1) {
    const g = grid[i]!;
    if (g < lo) lo = g;
    if (g > hi) hi = g;
  }
  const range = hi - lo;
  const out = new Float32Array(grid.length);
  if (!(range > 1e-9)) return out;
  for (let i = 0; i < grid.length; i += 1) out[i] = (grid[i]! - lo) / range;
  return out;
}

/** Bilinear sample of a row-major `w × h` grid at normalized `(u, v)`. */
export function sampleGrid(grid: Float32Array, w: number, h: number, u: number, v: number): number {
  const x = clamp01(u) * (w - 1);
  const y = clamp01(v) * (h - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const g = (cx: number, cy: number): number => grid[cy * w + cx]!;
  return lerp(lerp(g(x0, y0), g(x1, y0), fx), lerp(g(x0, y1), g(x1, y1), fx), fy);
}

export interface HeightfieldMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/** Centered `size × size` heightfield mesh from a normalized grid, heights scaled by `heightScale`. */
export function buildHeightfieldMesh(grid: Float32Array, w: number, h: number, size: number, heightScale: number): HeightfieldMesh {
  const positions = new Float32Array(w * h * 3);
  const normals = new Float32Array(w * h * 3);
  const uvs = new Float32Array(w * h * 2);
  const indices = new Uint32Array((w - 1) * (h - 1) * 6);
  const dx = size / (w - 1);
  const dz = size / (h - 1);
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      const i = r * w + c;
      positions[i * 3] = -size / 2 + c * dx;
      positions[i * 3 + 1] = grid[i]! * heightScale;
      positions[i * 3 + 2] = -size / 2 + r * dz;
      const hl = grid[r * w + Math.max(0, c - 1)]! * heightScale;
      const hr = grid[r * w + Math.min(w - 1, c + 1)]! * heightScale;
      const hd = grid[Math.max(0, r - 1) * w + c]! * heightScale;
      const hu = grid[Math.min(h - 1, r + 1) * w + c]! * heightScale;
      const n = v3normalize([hl - hr, 2 * Math.max(dx, dz), hd - hu]);
      normals[i * 3] = n[0];
      normals[i * 3 + 1] = n[1];
      normals[i * 3 + 2] = n[2];
      uvs[i * 2] = c / (w - 1);
      uvs[i * 2 + 1] = r / (h - 1);
    }
  }
  let k = 0;
  for (let r = 0; r < h - 1; r += 1) {
    for (let c = 0; c < w - 1; c += 1) {
      const a = r * w + c;
      const b = a + 1;
      const d = a + w;
      const e = d + 1;
      indices[k++] = a;
      indices[k++] = d;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = e;
    }
  }
  return { positions, normals, uvs, indices };
}

/** Resample a `[u, v]` route at `step` (normalized) and drape it on the heightfield, lifted by `lift`. */
export function drapeRoute(
  route: readonly (readonly [number, number])[],
  heightAt: (u: number, v: number) => number,
  size: number,
  lift: number,
  step = 0.01
): Vec3[] {
  const out: Vec3[] = [];
  const push = (u: number, v: number): void => {
    out.push([-size / 2 + u * size, heightAt(u, v) + lift, -size / 2 + v * size]);
  };
  for (let i = 0; i < route.length - 1; i += 1) {
    const [u0, v0] = route[i]!;
    const [u1, v1] = route[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / step));
    for (let j = 0; j < n; j += 1) push(lerp(u0, u1, j / n), lerp(v0, v1, j / n));
  }
  const last = route[route.length - 1]!;
  push(last[0], last[1]);
  return out;
}

/** Point at arc-length fraction `p` along a polyline. */
export function polylineAt(points: readonly Vec3[], p: number): Vec3 {
  if (points.length === 1) return points[0]!;
  const lengths: number[] = [0];
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1]! + v3length(v3sub(points[i]!, points[i - 1]!)));
  const total = lengths[lengths.length - 1]!;
  if (!(total > 0)) return points[0]!;
  const target = clamp01(p) * total;
  for (let i = 1; i < points.length; i += 1) {
    if (lengths[i]! >= target) {
      const seg = lengths[i]! - lengths[i - 1]!;
      return v3lerp(points[i - 1]!, points[i]!, seg > 0 ? (target - lengths[i - 1]!) / seg : 0);
    }
  }
  return points[points.length - 1]!;
}

// ---------------------------------------------------------------------------
// Cameras & projection
// ---------------------------------------------------------------------------
export function orbitPose(center: Vec3, radius: number, azimuthDeg: number, elevationDeg: number, fov: number): Explainer3DCameraPose {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return {
    position: [center[0] + radius * Math.cos(el) * Math.sin(az), center[1] + radius * Math.sin(el), center[2] + radius * Math.cos(el) * Math.cos(az)],
    target: center,
    fov
  };
}

/** Camera right vector (screen +x in world space). */
export function cameraRight(camera: Explainer3DCameraPose): Vec3 {
  const f = v3normalize(v3sub(camera.target, camera.position));
  const r = v3normalize(v3cross(f, [0, 1, 0]));
  return v3length(r) > 0 ? r : [1, 0, 0];
}

/** Perspective projection to NDC (`x, y ∈ [-1, 1]` on screen); `null` when behind the camera. */
export function projectToNdc(camera: Explainer3DCameraPose, aspect: number, point: Vec3): readonly [number, number] | null {
  const f = v3normalize(v3sub(camera.target, camera.position));
  const r = cameraRight(camera);
  const u = v3cross(r, f);
  const d = v3sub(point, camera.position);
  const z = v3dot(d, f);
  if (z <= 1e-6) return null;
  const tan = Math.tan(((camera.fov * Math.PI) / 180) / 2);
  return [v3dot(d, r) / (z * tan * aspect), v3dot(d, u) / (z * tan)];
}

/**
 * Resolve a label-leader side: explicit sides win; `auto` puts the label on the outside of the
 * screen-space centroid (projected x), falling back to world x when no camera is known.
 */
export function resolveLeaderSide(
  side: "left" | "right" | "auto" | undefined,
  worldPos: Vec3,
  centroid: Vec3,
  camera?: Explainer3DCameraPose,
  aspect = 16 / 9
): -1 | 1 {
  if (side === "left") return -1;
  if (side === "right") return 1;
  if (camera) {
    const p = projectToNdc(camera, aspect, worldPos);
    const c = projectToNdc(camera, aspect, centroid);
    if (p && c && Math.abs(p[0] - c[0]) > 1e-4) return p[0] < c[0] ? -1 : 1;
    if (p) return p[0] < 0 ? -1 : 1;
  }
  return worldPos[0] < centroid[0] ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Projected label → readcheck box
// ---------------------------------------------------------------------------
export interface ProjectedLabelLike {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly fontSize: number;
  readonly visible: boolean;
  readonly occlusionOpacity: number;
}

/**
 * Screen-space box for one engine-projected label (`x, y` is the CSS-pixel box center).
 * When the layer did not report a measured size, the box is estimated from the font size.
 * `scaleX/scaleY` convert CSS pixels to plate pixels.
 */
export function projectedLabelBox(label: ProjectedLabelLike, scaleX = 1, scaleY = 1): Label3DBox {
  const w = label.width && label.width > 0 ? label.width : label.text.length * label.fontSize * 0.58 + 12;
  const h = label.height && label.height > 0 ? label.height : label.fontSize * 1.35 + 6;
  const alpha = label.visible ? clamp01(label.occlusionOpacity) : 0;
  return {
    text: label.text,
    role: "label3d",
    source: "label3d",
    x0: (label.x - w / 2) * scaleX,
    y0: (label.y - h / 2) * scaleY,
    x1: (label.x + w / 2) * scaleX,
    y1: (label.y + h / 2) * scaleY,
    alpha
  };
}

/** Font of burned plate labels: heavier than the DOM label layer's, with CJK and Arabic fallbacks. */
const PLATE_LABEL_WEIGHT = 700;
const PLATE_LABEL_FAMILY =
  'Inter, "SF Pro Display", system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Geeza Pro", sans-serif';

/**
 * Burn-in layout for an engine-projected label, in the engine's `LabelBurnInInstruction` form so
 * `drawLabelBurnIn` paints it. The box is exactly `projectedLabelBox`'s, so what viewers see is what
 * readcheck measured; the font, pill and leader are the studio's own look.
 */
export function labelBurnInstruction(
  label: ProjectedLabelLike & {
    readonly id?: string;
    readonly role?: LabelBurnInInstruction["role"];
    readonly occluded?: boolean;
    readonly clamped?: boolean;
    readonly color?: string;
    readonly background?: string;
    readonly leader?: boolean;
    readonly anchorX?: number;
    readonly anchorY?: number;
  },
  scaleX = 1,
  scaleY = 1
): LabelBurnInInstruction | null {
  if (!label.visible || !label.text.trim()) return null;
  const { x0, y0, x1, y1, alpha } = projectedLabelBox(label, scaleX, scaleY);
  if (alpha <= 0.01) return null;
  const fontPx = Math.max(11, label.fontSize * scaleY);
  const color = label.color && label.color.trim() ? label.color : "#f8fafc";
  let leader: LabelBurnInInstruction["leader"];
  if (label.leader && label.anchorX !== undefined && label.anchorY !== undefined) {
    // From the box edge to the anchor; dropped when the anchor is under or touching the pill.
    const ax = label.anchorX * scaleX;
    const ay = label.anchorY * scaleY;
    const ex = clamp(ax, x0, x1);
    const ey = clamp(ay, y0, y1);
    if (Math.hypot(ax - ex, ay - ey) > 2) {
      leader = { x1: ex, y1: ey, x2: ax, y2: ay, width: Math.max(1.5, fontPx * 0.09), color, opacity: alpha, cap: "butt" };
    }
  }
  return {
    id: label.id ?? label.text,
    text: label.text,
    role: label.role,
    box: { x0, y0, x1, y1 },
    centerX: (x0 + x1) / 2,
    centerY: (y0 + y1) / 2,
    font: `${PLATE_LABEL_WEIGHT} ${fontPx.toFixed(1)}px ${PLATE_LABEL_FAMILY}`,
    fontPx,
    color,
    background: label.background && label.background.trim() ? label.background : "rgba(7, 12, 21, 0.78)",
    borderColor: "transparent",
    borderWidth: 0,
    radius: Math.min(10, (y1 - y0) / 2),
    maxTextWidth: Math.max(1, x1 - x0 - 8),
    opacity: alpha,
    occluded: label.occluded ?? false,
    clamped: label.clamped ?? false,
    ...(leader ? { leader } : {})
  };
}

/**
 * Readcheck sample times for plate label export: every shot start + 0.3 s and every 0.5 s,
 * clipped to `[0, duration)`, deduped, sorted, evenly thinned to at most `cap` (shot samples kept first).
 */
export function labelSampleTimes(shotStarts: readonly number[], durationSec: number, cap = 120): number[] {
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  const shotTimes = [...new Set(shotStarts.map((s) => round(s + 0.3)).filter((t) => t >= 0 && t < durationSec))].sort((a, b) => a - b);
  const grid: number[] = [];
  for (let t = 0; t < durationSec - 1e-9; t += 0.5) grid.push(round(t));
  const shotSet = new Set(shotTimes);
  const rest = grid.filter((t) => !shotSet.has(t));
  let kept = shotTimes.slice(0, cap);
  const room = cap - kept.length;
  if (room > 0) {
    if (rest.length <= room) kept = kept.concat(rest);
    else for (let i = 0; i < room; i += 1) kept.push(rest[Math.floor((i * rest.length) / room)]!);
  }
  return [...new Set(kept)].sort((a, b) => a - b);
}
