/**
 * Aura3D 6.4.0 (UE5 Pillar 3) — Composable PCG Biome & Spline-Exclusion Graph.
 *
 * Deterministic hash-keyed PCG DAG (`PcgBiomeGraph`), serializable Field-AST →
 * WebGPU WGSL `@compute` compiler (`compilePcgFieldToWgsl`), dual-owner exclusion
 * masks (`DualOwnerExclusionMask`), and terrain-fitted spline structures.
 * Pure deterministic TypeScript; zero Three.js; zero top-level side effects.
 */

export type PcgVec2 = readonly [number, number];
export type PcgVec3 = readonly [number, number, number];
export interface PcgBounds2D { readonly minX: number; readonly minZ: number; readonly maxX: number; readonly maxZ: number; }
export type PcgHeightSampler = (x: number, z: number) => number;
export type PcgMoistureSampler = (x: number, z: number) => number;
export type PcgBlockerKind = "road" | "river" | "water" | "building" | "custom";
export type PcgStructureKind = "fence" | "lamps" | "bridge";
export type PcgPathScatterSide = "center" | "left" | "right" | "both";

/* -------------------------------------------------------------------------- */
/* 1. Serializable Field-AST & CPU / WebGPU WGSL Compute Compiler             */
/* -------------------------------------------------------------------------- */

export type PcgFieldNode =
  | { readonly kind: "elevation"; readonly min?: number; readonly max?: number }
  | { readonly kind: "slope"; readonly minDeg?: number; readonly maxDeg?: number }
  | { readonly kind: "moisture"; readonly min?: number; readonly max?: number }
  | { readonly kind: "splineSdf"; readonly minDistance?: number; readonly maxDistance?: number }
  | { readonly kind: "noise"; readonly frequency: number; readonly seed?: number; readonly octaves?: number; readonly threshold?: number }
  | { readonly kind: "smoothstep"; readonly edge0: number; readonly edge1: number; readonly input: PcgFieldNode }
  | { readonly kind: "and"; readonly children: readonly PcgFieldNode[] }
  | { readonly kind: "or"; readonly children: readonly PcgFieldNode[] };

export interface PcgFieldSampleContext {
  readonly x: number;
  readonly z: number;
  readonly elevation: number;
  readonly slopeDeg: number;
  readonly moisture: number;
  readonly splineSdf: number;
}

export interface CompilePcgWgslOptions {
  readonly workgroupSize?: number;
  readonly entryPoint?: string;
  readonly threshold?: number;
}

export interface PcgWgslBindingDescriptor {
  readonly binding: number;
  readonly name: string;
  readonly kind: "uniform" | "read-only-storage" | "storage";
}

export interface CompiledPcgWgslResult {
  readonly wgsl: string;
  readonly entryPoint: string;
  readonly workgroupSize: number;
  readonly astHash: number;
  readonly threshold: number;
  readonly predicateExpression: string;
  readonly bindings: readonly PcgWgslBindingDescriptor[];
}

const F32 = Math.fround;
const INV_24BIT = F32(1 / 16777216);

function assertFinite(v: number, label: string): void {
  if (!Number.isFinite(v)) throw new RangeError(`${label} must be finite, got ${String(v)}.`);
}
function assertPos(v: number, label: string): void {
  if (!Number.isFinite(v) || v <= 0) throw new RangeError(`${label} must be > 0 and finite, got ${String(v)}.`);
}
function assertNonNeg(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${label} must be >= 0 and finite, got ${String(v)}.`);
}
function assertRange(min: number | undefined, max: number | undefined, label: string, lo = -Infinity, hi = Infinity): void {
  if (min !== undefined) {
    assertFinite(min, `${label}.min`);
    if (min < lo || min > hi) throw new RangeError(`${label}.min must be in [${lo}, ${hi}].`);
  }
  if (max !== undefined) {
    assertFinite(max, `${label}.max`);
    if (max < lo || max > hi) throw new RangeError(`${label}.max must be in [${lo}, ${hi}].`);
  }
  if (min !== undefined && max !== undefined && min > max) throw new RangeError(`${label}: min (${min}) > max (${max}).`);
}
function assertBounds(b: PcgBounds2D, label: string, allowDegenerate = false): void {
  if (!b || typeof b !== "object") throw new RangeError(`${label} must be a PcgBounds2D object.`);
  assertFinite(b.minX, `${label}.minX`); assertFinite(b.minZ, `${label}.minZ`);
  assertFinite(b.maxX, `${label}.maxX`); assertFinite(b.maxZ, `${label}.maxZ`);
  const bad = allowDegenerate ? (b.minX > b.maxX || b.minZ > b.maxZ) : (b.minX >= b.maxX || b.minZ >= b.maxZ);
  if (bad) throw new RangeError(`${label} has inverted extents.`);
}
function assertSpline(pts: readonly PcgVec3[], label: string): void {
  if (!Array.isArray(pts) || pts.length < 2) throw new RangeError(`${label} requires at least 2 spline points.`);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p || p.length !== 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
      throw new RangeError(`${label}[${i}] must be a finite 3D point.`);
    }
  }
}

/** Deterministic 32-bit FNV-1a string hash. */
export function hashPcgString(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h = Math.imul(h ^ input.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Exact 32-bit unsigned integer mix shared bit-for-bit with WGSL `pcg_hash2u`. */
export function pcgHash2u(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function createPrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bit-identical `f32` lattice value noise matching WGSL `pcg_noise2d`. */
export function pcgNoise2D(x: number, z: number, frequency: number, seed = 0, octaves = 1): number {
  let sum = F32(0), amp = F32(1), norm = F32(0), freq = F32(frequency);
  const baseSeed = seed >>> 0;
  for (let o = 0; o < octaves; o++) {
    const sx = F32(F32(x) * freq), sz = F32(F32(z) * freq);
    const ix = Math.floor(sx) | 0, iz = Math.floor(sz) | 0;
    const fx = F32(sx - F32(ix)), fz = F32(sz - F32(iz));
    const ux = F32(F32(fx * fx) * F32(F32(3) - F32(F32(2) * fx)));
    const uz = F32(F32(fz * fz) * F32(F32(3) - F32(F32(2) * fz)));
    const os = (baseSeed + Math.imul(o, 0x9e3779b9)) >>> 0;
    const v00 = F32((pcgHash2u(ix, iz, os) >>> 8) * INV_24BIT);
    const v10 = F32((pcgHash2u((ix + 1) | 0, iz, os) >>> 8) * INV_24BIT);
    const v01 = F32((pcgHash2u(ix, (iz + 1) | 0, os) >>> 8) * INV_24BIT);
    const v11 = F32((pcgHash2u((ix + 1) | 0, (iz + 1) | 0, os) >>> 8) * INV_24BIT);
    const nx0 = F32(v00 + F32(F32(v10 - v00) * ux));
    const nx1 = F32(v01 + F32(F32(v11 - v01) * ux));
    sum = F32(sum + F32(F32(nx0 + F32(F32(nx1 - nx0) * uz)) * amp));
    norm = F32(norm + amp);
    amp = F32(amp * F32(0.5));
    freq = F32(freq * F32(2));
  }
  return norm > 0 ? F32(sum / norm) : F32(0);
}

function f32Smoothstep(edge0: number, edge1: number, x: number): number {
  const raw = F32(F32(F32(x) - F32(edge0)) / F32(F32(edge1) - F32(edge0)));
  const t = raw <= 0 ? F32(0) : raw >= 1 ? F32(1) : raw;
  return F32(F32(t * t) * F32(F32(3) - F32(F32(2) * t)));
}

function wgslF32(v: number): string {
  const f = F32(v);
  if (Object.is(f, -0) || f === 0) return "0.0";
  const s = String(f);
  return s.includes(".") || s.includes("e") || s.includes("E") ? s : `${s}.0`;
}

/** Validate a serializable `PcgFieldNode` AST, throwing `RangeError` on invalid inputs. */
export function validatePcgFieldNode(node: PcgFieldNode, path = "field"): void {
  if (!node || typeof node !== "object") throw new RangeError(`${path}: field node must be an object.`);
  switch (node.kind) {
    case "elevation":
    case "moisture":
      assertRange(node.min, node.max, path); return;
    case "slope":
      assertRange(node.minDeg, node.maxDeg, path, 0, 90); return;
    case "splineSdf":
      assertRange(node.minDistance, node.maxDistance, path); return;
    case "noise":
      assertPos(node.frequency, `${path}.frequency`);
      if (node.seed !== undefined) assertFinite(node.seed, `${path}.seed`);
      if (node.octaves !== undefined && (!Number.isInteger(node.octaves) || node.octaves < 1 || node.octaves > 8)) {
        throw new RangeError(`${path}.octaves must be an integer in [1, 8].`);
      }
      if (node.threshold !== undefined) assertFinite(node.threshold, `${path}.threshold`);
      return;
    case "smoothstep":
      assertFinite(node.edge0, `${path}.edge0`); assertFinite(node.edge1, `${path}.edge1`);
      if (F32(node.edge0) === F32(node.edge1)) throw new RangeError(`${path}: smoothstep edge0 and edge1 must differ.`);
      validatePcgFieldNode(node.input, `${path}.input`); return;
    case "and":
    case "or":
      if (!Array.isArray(node.children) || node.children.length === 0) {
        throw new RangeError(`${path}.${node.kind} requires at least one child.`);
      }
      for (let i = 0; i < node.children.length; i++) validatePcgFieldNode(node.children[i]!, `${path}.children[${i}]`);
      return;
    default:
      throw new RangeError(`${path}: unsupported field kind "${String((node as { kind?: unknown }).kind)}".`);
  }
}

function evalRange(value: number, min?: number, max?: number): number {
  const v = F32(value);
  if (min === undefined && max === undefined) return v;
  return (min === undefined || v >= F32(min)) && (max === undefined || v <= F32(max)) ? F32(1) : F32(0);
}

/** Evaluate a `PcgFieldNode` predicate on CPU using exact `f32` arithmetic matching WGSL. */
export function evaluatePcgField(node: PcgFieldNode, ctx: PcgFieldSampleContext): number {
  validatePcgFieldNode(node);
  return evalPcgFieldFast(node, ctx);
}

function evalPcgFieldFast(node: PcgFieldNode, ctx: PcgFieldSampleContext): number {
  switch (node.kind) {
    case "elevation": return evalRange(ctx.elevation, node.min, node.max);
    case "slope": return evalRange(ctx.slopeDeg, node.minDeg, node.maxDeg);
    case "moisture": return evalRange(ctx.moisture, node.min, node.max);
    case "splineSdf": return evalRange(ctx.splineSdf, node.minDistance, node.maxDistance);
    case "noise": {
      const n = pcgNoise2D(ctx.x, ctx.z, node.frequency, node.seed ?? 0, node.octaves ?? 1);
      return node.threshold !== undefined ? (n >= F32(node.threshold) ? F32(1) : F32(0)) : n;
    }
    case "smoothstep": return f32Smoothstep(node.edge0, node.edge1, evalPcgFieldFast(node.input, ctx));
    case "and": return F32(node.children.reduce((a, c) => Math.min(a, evalPcgFieldFast(c, ctx)), Infinity));
    case "or": return F32(node.children.reduce((a, c) => Math.max(a, evalPcgFieldFast(c, ctx)), -Infinity));
  }
}

function lowerRangeWgsl(expr: string, min?: number, max?: number): string {
  if (min === undefined && max === undefined) return expr;
  const parts: string[] = [];
  if (min !== undefined) parts.push(`(${expr} >= ${wgslF32(min)})`);
  if (max !== undefined) parts.push(`(${expr} <= ${wgslF32(max)})`);
  return `select(0.0, 1.0, ${parts.join(" && ")})`;
}

function lowerFieldToWgsl(node: PcgFieldNode): string {
  switch (node.kind) {
    case "elevation": return lowerRangeWgsl("p.position.y", node.min, node.max);
    case "slope": return lowerRangeWgsl("p.slopeDeg", node.minDeg, node.maxDeg);
    case "moisture": return lowerRangeWgsl("p.moisture", node.min, node.max);
    case "splineSdf": return lowerRangeWgsl("splineSdf", node.minDistance, node.maxDistance);
    case "noise": {
      const call = `pcg_noise2d(p.position.x, p.position.z, ${wgslF32(node.frequency)}, ${(node.seed ?? 0) >>> 0}u, ${node.octaves ?? 1}u)`;
      return node.threshold !== undefined ? `select(0.0, 1.0, ${call} >= ${wgslF32(node.threshold)})` : call;
    }
    case "smoothstep": return `pcg_smoothstep(${wgslF32(node.edge0)}, ${wgslF32(node.edge1)}, ${lowerFieldToWgsl(node.input)})`;
    case "and": return node.children.map(lowerFieldToWgsl).reduce((a, b) => `min(${a}, ${b})`);
    case "or": return node.children.map(lowerFieldToWgsl).reduce((a, b) => `max(${a}, ${b})`);
  }
}

/**
 * Compile a serializable `PcgFieldNode` predicate AST directly into a WebGPU WGSL
 * `@compute` shader emitting GPU-resident row-major 3×4 instance matrices.
 */
export function compilePcgFieldToWgsl(ast: PcgFieldNode, options: CompilePcgWgslOptions = {}): CompiledPcgWgslResult {
  validatePcgFieldNode(ast);
  const workgroupSize = options.workgroupSize ?? 64;
  if (!Number.isInteger(workgroupSize) || workgroupSize < 1 || workgroupSize > 256) {
    throw new RangeError(`compilePcgFieldToWgsl: workgroupSize must be an integer in [1, 256], got ${String(workgroupSize)}.`);
  }
  const entryPoint = (options.entryPoint ?? "pcg_scatter_main").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(entryPoint)) {
    throw new RangeError(`compilePcgFieldToWgsl: invalid WGSL entryPoint "${entryPoint}".`);
  }
  const threshold = options.threshold ?? 0.5;
  assertFinite(threshold, "compilePcgFieldToWgsl.threshold");

  const predicateExpression = lowerFieldToWgsl(ast);
  const astHash = hashPcgString(JSON.stringify({ ast, workgroupSize, entryPoint, threshold: F32(threshold) }));
  const wgsl = `// Aura3D PCG Field-AST Compute Shader (0x${astHash.toString(16).padStart(8, "0")})
struct PcgUniforms {
  candidateCount: u32, splineSegmentCount: u32, maxInstances: u32, seed: u32,
  waterLevel: f32, shoreMargin: f32, threshold: f32, pad0: f32,
};
struct PcgCandidatePoint {
  position: vec3<f32>, slopeDeg: f32, moisture: f32, splineSdf: f32,
  blockerSdf: f32, yawRad: f32, scale: f32, biomeId: f32, variation: f32, pad0: f32,
};
struct PcgSplineSegment { a: vec2<f32>, b: vec2<f32>, halfWidth: f32, pad0: f32, pad1: f32, pad2: f32, };
struct PcgInstanceMatrix { row0: vec4<f32>, row1: vec4<f32>, row2: vec4<f32>, meta: vec4<f32>, };
struct PcgCounter { count: atomic<u32>, };

@group(0) @binding(0) var<uniform> uniforms: PcgUniforms;
@group(0) @binding(1) var<storage, read> candidates: array<PcgCandidatePoint>;
@group(0) @binding(2) var<storage, read> splineSegments: array<PcgSplineSegment>;
@group(0) @binding(3) var<storage, read_write> outInstances: array<PcgInstanceMatrix>;
@group(0) @binding(4) var<storage, read_write> counter: PcgCounter;

fn pcg_hash2u(ix: i32, iz: i32, seed: u32) -> u32 {
  var h: u32 = (bitcast<u32>(ix) * 0x27d4eb2du) ^ (bitcast<u32>(iz) * 0x165667b1u) ^ (seed * 0x9e3779b9u);
  h = (h ^ (h >> 15u)) * 0x85ebca6bu;
  h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
  return h ^ (h >> 16u);
}

fn pcg_noise2d(x: f32, z: f32, frequency: f32, seed: u32, octaves: u32) -> f32 {
  var sum: f32 = 0.0; var amp: f32 = 1.0; var norm: f32 = 0.0; var freq: f32 = frequency;
  for (var o: u32 = 0u; o < octaves; o = o + 1u) {
    let sx: f32 = x * freq; let sz: f32 = z * freq;
    let ix: i32 = i32(floor(sx)); let iz: i32 = i32(floor(sz));
    let fx: f32 = sx - f32(ix); let fz: f32 = sz - f32(iz);
    let ux: f32 = (fx * fx) * (3.0 - (2.0 * fx)); let uz: f32 = (fz * fz) * (3.0 - (2.0 * fz));
    let os: u32 = seed + (o * 0x9e3779b9u);
    let v00: f32 = f32(pcg_hash2u(ix, iz, os) >> 8u) * 0.000000059604644775390625;
    let v10: f32 = f32(pcg_hash2u(ix + 1, iz, os) >> 8u) * 0.000000059604644775390625;
    let v01: f32 = f32(pcg_hash2u(ix, iz + 1, os) >> 8u) * 0.000000059604644775390625;
    let v11: f32 = f32(pcg_hash2u(ix + 1, iz + 1, os) >> 8u) * 0.000000059604644775390625;
    let nx0: f32 = v00 + ((v10 - v00) * ux); let nx1: f32 = v01 + ((v11 - v01) * ux);
    sum = sum + ((nx0 + ((nx1 - nx0) * uz)) * amp);
    norm = norm + amp; amp = amp * 0.5; freq = freq * 2.0;
  }
  return select(0.0, sum / norm, norm > 0.0);
}

fn pcg_smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t: f32 = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return (t * t) * (3.0 - (2.0 * t));
}

fn pcg_spline_sdf(px: f32, pz: f32, fallbackSdf: f32) -> f32 {
  if (uniforms.splineSegmentCount == 0u) { return fallbackSdf; }
  var minSdf: f32 = 1e9;
  let pt = vec2<f32>(px, pz);
  for (var i: u32 = 0u; i < uniforms.splineSegmentCount; i = i + 1u) {
    let seg = splineSegments[i];
    let ab = seg.b - seg.a;
    let lenSq = dot(ab, ab);
    let t = select(0.0, clamp(dot(pt - seg.a, ab) / lenSq, 0.0, 1.0), lenSq > 1e-8);
    minSdf = min(minSdf, length(pt - (seg.a + ab * t)) - seg.halfWidth);
  }
  return minSdf;
}

fn pcg_eval_field(p: PcgCandidatePoint, splineSdf: f32) -> f32 {
  return ${predicateExpression};
}

@compute @workgroup_size(${workgroupSize}, 1, 1)
fn ${entryPoint}(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx: u32 = gid.x;
  if (idx >= uniforms.candidateCount) { return; }
  let p = candidates[idx];
  if (p.position.y <= uniforms.waterLevel + uniforms.shoreMargin || p.blockerSdf <= 0.0) { return; }
  let splineSdf: f32 = pcg_spline_sdf(p.position.x, p.position.z, p.splineSdf);
  let weight: f32 = pcg_eval_field(p, splineSdf);
  if (weight < uniforms.threshold) { return; }
  let slot: u32 = atomicAdd(&counter.count, 1u);
  if (slot >= uniforms.maxInstances) { return; }
  let c: f32 = cos(p.yawRad) * p.scale;
  let s: f32 = sin(p.yawRad) * p.scale;
  outInstances[slot] = PcgInstanceMatrix(
    vec4<f32>(c, 0.0, s, p.position.x),
    vec4<f32>(0.0, p.scale, 0.0, p.position.y),
    vec4<f32>(-s, 0.0, c, p.position.z),
    vec4<f32>(weight, p.biomeId, p.variation, 1.0)
  );
}
`;
  return {
    wgsl, entryPoint, workgroupSize, astHash, threshold: F32(threshold), predicateExpression,
    bindings: [
      { binding: 0, name: "uniforms", kind: "uniform" },
      { binding: 1, name: "candidates", kind: "read-only-storage" },
      { binding: 2, name: "splineSegments", kind: "read-only-storage" },
      { binding: 3, name: "outInstances", kind: "storage" },
      { binding: 4, name: "counter", kind: "storage" }
    ]
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Spline Resampling & Dual-Owner Exclusion Masks                          */
/* -------------------------------------------------------------------------- */

interface SampledPolyline {
  readonly points: readonly PcgVec3[];
  readonly cumLen: readonly number[];
  readonly totalLength: number;
  readonly bounds: PcgBounds2D;
}

function catmull1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function sampleSplinePolyline(pts: readonly PcgVec3[], samplesPerSeg = 8): SampledPolyline {
  assertSpline(pts, "spline.points");
  if (!Number.isInteger(samplesPerSeg) || samplesPerSeg < 1) throw new RangeError("samplesPerSegment must be an integer >= 1.");
  const out: PcgVec3[] = [];
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[Math.min(n - 1, i + 2)]!;
    const steps = n === 2 ? 1 : samplesPerSeg;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push(n === 2
        ? [p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t, p1[2] + (p2[2] - p1[2]) * t]
        : [catmull1D(p0[0], p1[0], p2[0], p3[0], t), catmull1D(p0[1], p1[1], p2[1], p3[1], t), catmull1D(p0[2], p1[2], p2[2], p3[2], t)]);
    }
  }
  out.push(pts[n - 1]!);
  const cumLen = [0];
  let total = 0, minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < out.length; i++) {
    const p = out[i]!;
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    if (i > 0) {
      total += Math.hypot(p[0] - out[i - 1]![0], p[2] - out[i - 1]![2]);
      cumLen.push(total);
    }
  }
  return { points: out, cumLen, totalLength: total, bounds: { minX, minZ, maxX, maxZ } };
}

function pointAtArcLength(poly: SampledPolyline, dist: number): { readonly point: PcgVec3; readonly tangentXZ: PcgVec2 } {
  const c = Math.max(0, Math.min(poly.totalLength, dist));
  let lo = 0, hi = poly.cumLen.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (poly.cumLen[mid]! <= c) lo = mid; else hi = mid - 1;
  }
  const a = poly.points[lo]!, b = poly.points[Math.min(lo + 1, poly.points.length - 1)]!;
  const seg = poly.cumLen[lo + 1]! - poly.cumLen[lo]!;
  const t = seg > 1e-8 ? (c - poly.cumLen[lo]!) / seg : 0;
  const dx = b[0] - a[0], dz = b[2] - a[2], hLen = Math.hypot(dx, dz);
  return {
    point: [a[0] + dx * t, a[1] + (b[1] - a[1]) * t, a[2] + dz * t],
    tangentXZ: hLen > 1e-8 ? [dx / hLen, dz / hLen] : [0, 1]
  };
}

function distToPolyline2D(poly: SampledPolyline, x: number, z: number): { readonly dist: number; readonly roadY: number } {
  let bestSq = Infinity, bestY = 0;
  for (let i = 0; i < poly.points.length - 1; i++) {
    const a = poly.points[i]!, b = poly.points[i + 1]!;
    const abx = b[0] - a[0], abz = b[2] - a[2], lSq = abx * abx + abz * abz;
    const t = lSq > 1e-10 ? Math.max(0, Math.min(1, ((x - a[0]) * abx + (z - a[2]) * abz) / lSq)) : 0;
    const dSq = (x - (a[0] + abx * t)) ** 2 + (z - (a[2] + abz * t)) ** 2;
    if (dSq < bestSq) { bestSq = dSq; bestY = a[1] + (b[1] - a[1]) * t; }
  }
  return { dist: Math.sqrt(bestSq), roadY: bestY };
}

export interface PcgExclusionQuery {
  readonly blocked: boolean;
  readonly blockerId: string | null;
  readonly blockerKind: PcgBlockerKind | null;
  readonly biomeOwner: string | null;
  readonly biomeConflict: boolean;
  readonly splineSdf: number;
  readonly blockerSdf: number;
}

/**
 * Tracks BOTH parent biome ownership AND road/river/water/building SDF blockers
 * independently so editing or clearing one biome never unblocks roads or water.
 */
export class DualOwnerExclusionMask {
  private readonly splines = new Map<string, { id: string; kind: PcgBlockerKind; poly: SampledPolyline; expand: number }>();
  private readonly boxes = new Map<string, { id: string; kind: PcgBlockerKind; bounds: PcgBounds2D; pad: number }>();
  private readonly circles = new Map<string, { id: string; kind: PcgBlockerKind; x: number; z: number; r: number }>();
  private readonly biomeClaims = new Map<string, { x: number; z: number; r: number }[]>();
  private waterLevel: number | null = null;
  private shoreMargin = 0;
  private blockerVersion = 1;

  registerSplineBlocker(id: string, kind: PcgBlockerKind, points: readonly PcgVec3[], halfWidth: number, padding = 0, samplesPerSeg = 8): PcgBounds2D {
    if (!id.trim()) throw new RangeError("registerSplineBlocker: id must be non-empty.");
    assertPos(halfWidth, "splineBlocker.halfWidth"); assertNonNeg(padding, "splineBlocker.padding");
    const poly = sampleSplinePolyline(points, samplesPerSeg);
    const expand = halfWidth + padding;
    this.splines.set(id, { id, kind, poly, expand });
    this.blockerVersion += 1;
    return { minX: poly.bounds.minX - expand, minZ: poly.bounds.minZ - expand, maxX: poly.bounds.maxX + expand, maxZ: poly.bounds.maxZ + expand };
  }

  registerBoxBlocker(id: string, kind: PcgBlockerKind, bounds: PcgBounds2D, padding = 0): void {
    if (!id.trim()) throw new RangeError("registerBoxBlocker: id must be non-empty.");
    assertBounds(bounds, "boxBlocker.bounds"); assertNonNeg(padding, "boxBlocker.padding");
    this.boxes.set(id, { id, kind, bounds, pad: padding });
    this.blockerVersion += 1;
  }

  registerCircleBlocker(id: string, kind: PcgBlockerKind, x: number, z: number, radius: number): void {
    if (!id.trim()) throw new RangeError("registerCircleBlocker: id must be non-empty.");
    assertFinite(x, "circleBlocker.x"); assertFinite(z, "circleBlocker.z"); assertPos(radius, "circleBlocker.radius");
    this.circles.set(id, { id, kind, x, z, r: radius });
    this.blockerVersion += 1;
  }

  setWaterLevel(waterLevel: number | null, shoreMargin = 0): void {
    if (waterLevel !== null) assertFinite(waterLevel, "waterLevel");
    assertNonNeg(shoreMargin, "shoreMargin");
    this.waterLevel = waterLevel; this.shoreMargin = shoreMargin; this.blockerVersion += 1;
  }

  removeBlocker(id: string): boolean {
    const ok = this.splines.delete(id) || this.boxes.delete(id) || this.circles.delete(id);
    if (ok) this.blockerVersion += 1;
    return ok;
  }

  claimBiomePoint(biomeId: string, x: number, z: number, radius: number): void {
    if (!biomeId.trim()) throw new RangeError("claimBiomePoint: biomeId must be non-empty.");
    assertFinite(x, "claim.x"); assertFinite(z, "claim.z"); assertNonNeg(radius, "claim.radius");
    let list = this.biomeClaims.get(biomeId);
    if (!list) { list = []; this.biomeClaims.set(biomeId, list); }
    list.push({ x, z, r: radius });
  }

  /** Clear only one biome's claims — never removes road/river/water/building blockers. */
  clearBiomeOwner(biomeId: string): void { this.biomeClaims.delete(biomeId); }

  clearBiomeClaimsInBounds(biomeId: string, b: PcgBounds2D): void {
    const list = this.biomeClaims.get(biomeId);
    if (list) this.biomeClaims.set(biomeId, list.filter((c) => c.x < b.minX || c.x > b.maxX || c.z < b.minZ || c.z > b.maxZ));
  }

  getBlockerVersion(): number { return this.blockerVersion; }
  getWaterLevel(): { readonly waterLevel: number | null; readonly shoreMargin: number } {
    return { waterLevel: this.waterLevel, shoreMargin: this.shoreMargin };
  }

  queryPoint(x: number, z: number, elevation: number, requestingBiomeId?: string | null): PcgExclusionQuery {
    let splineSdf = 1e6, blockerSdf = 1e6;
    let blockerId: string | null = null, blockerKind: PcgBlockerKind | null = null;
    if (this.waterLevel !== null) {
      const wd = elevation - (this.waterLevel + this.shoreMargin);
      if (wd < blockerSdf) { blockerSdf = wd; if (wd <= 0) { blockerId = "water_plane"; blockerKind = "water"; } }
    }
    for (const s of this.splines.values()) {
      const d = distToPolyline2D(s.poly, x, z).dist - s.expand;
      if (d < splineSdf) splineSdf = d;
      if (d < blockerSdf) { blockerSdf = d; if (d <= 0) { blockerId = s.id; blockerKind = s.kind; } }
    }
    for (const b of this.boxes.values()) {
      const cx = (b.bounds.minX + b.bounds.maxX) * 0.5, cz = (b.bounds.minZ + b.bounds.maxZ) * 0.5;
      const dx = Math.abs(x - cx) - ((b.bounds.maxX - b.bounds.minX) * 0.5 + b.pad);
      const dz = Math.abs(z - cz) - ((b.bounds.maxZ - b.bounds.minZ) * 0.5 + b.pad);
      const d = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
      if (d < blockerSdf) { blockerSdf = d; if (d <= 0) { blockerId = b.id; blockerKind = b.kind; } }
    }
    for (const c of this.circles.values()) {
      const d = Math.hypot(x - c.x, z - c.z) - c.r;
      if (d < blockerSdf) { blockerSdf = d; if (d <= 0) { blockerId = c.id; blockerKind = c.kind; } }
    }
    let biomeOwner: string | null = null, biomeConflict = false;
    for (const [bId, claims] of this.biomeClaims.entries()) {
      for (const cl of claims) {
        if (cl.r > 0 && Math.hypot(x - cl.x, z - cl.z) < cl.r) {
          biomeOwner = bId;
          if (requestingBiomeId && bId !== requestingBiomeId) biomeConflict = true;
          break;
        }
      }
      if (biomeConflict) break;
    }
    return { blocked: blockerId !== null || biomeConflict, blockerId, blockerKind, biomeOwner, biomeConflict, splineSdf: F32(splineSdf), blockerSdf: F32(blockerSdf) };
  }

  isExcluded(x: number, z: number, elevation: number, requestingBiomeId?: string | null): boolean {
    return this.queryPoint(x, z, elevation, requestingBiomeId).blocked;
  }
}

/* -------------------------------------------------------------------------- */
/* 3. Composable Node Types, Matrices & Validation                            */
/* -------------------------------------------------------------------------- */

export interface PcgBiomeBandDef {
  readonly id: string;
  readonly minElevation?: number; readonly maxElevation?: number;
  readonly minSlopeDeg?: number; readonly maxSlopeDeg?: number;
  readonly minMoisture?: number; readonly maxMoisture?: number;
  readonly priority?: number; readonly exclusionRadius?: number;
}

export type PcgNodeDefinition =
  | { readonly id: string; readonly kind: "heightfieldSample"; readonly inputs?: readonly string[]; readonly gridStep?: number }
  | { readonly id: string; readonly kind: "biomeBands"; readonly inputs?: readonly string[]; readonly bands: readonly PcgBiomeBandDef[] }
  | {
      readonly id: string; readonly kind: "poissonScatter"; readonly inputs?: readonly string[];
      readonly assetId: string; readonly biomeId?: string; readonly minDistance: number; readonly density?: number;
      readonly maxPointsPerChunk?: number; readonly maxCandidates?: number; readonly scaleRange?: readonly [number, number];
      readonly alignToNormal?: number; readonly sink?: number; readonly seedOffset?: number;
    }
  | {
      readonly id: string; readonly kind: "splineRoadCarve"; readonly inputs?: readonly string[];
      readonly points: readonly PcgVec3[]; readonly halfWidth: number; readonly shoulderWidth?: number;
      readonly exclusionPadding?: number; readonly elevationMode?: "followTerrain" | "splineY";
      readonly samplesPerSegment?: number; readonly blockerKind?: "road" | "river";
    }
  | { readonly id: string; readonly kind: "waterExclude"; readonly inputs?: readonly string[]; readonly waterLevel: number; readonly shoreMargin?: number }
  | {
      readonly id: string; readonly kind: "slopeMoistureFilter"; readonly inputs?: readonly string[];
      readonly minSlopeDeg?: number; readonly maxSlopeDeg?: number; readonly minMoisture?: number; readonly maxMoisture?: number;
      readonly minElevation?: number; readonly maxElevation?: number; readonly predicate?: PcgFieldNode; readonly threshold?: number;
    }
  | {
      readonly id: string; readonly kind: "pointScatterOnPath"; readonly inputs?: readonly string[];
      readonly points: readonly PcgVec3[]; readonly spacing: number; readonly assetId: string; readonly biomeId?: string;
      readonly lateralOffset?: number; readonly side?: PcgPathScatterSide; readonly jitter?: number;
      readonly scaleRange?: readonly [number, number]; readonly alignToPath?: boolean; readonly samplesPerSegment?: number;
    }
  | {
      readonly id: string; readonly kind: "terrainFittedFence"; readonly inputs?: readonly string[];
      readonly points: readonly PcgVec3[]; readonly structureKind?: PcgStructureKind; readonly postSpacing: number;
      readonly postHeight?: number; readonly railCount?: number; readonly railHeights?: readonly number[];
      readonly railWidth?: number; readonly railThickness?: number; readonly lateralOffset?: number;
      readonly side?: PcgPathScatterSide; readonly deckElevation?: number; readonly postAssetId?: string;
      readonly railAssetId?: string; readonly samplesPerSegment?: number;
    }
  | { readonly id: string; readonly kind: "mergeInstancedChunks"; readonly inputs?: readonly string[] };

export type PcgPlacementEdit =
  | { readonly kind: "add"; readonly id: string; readonly assetId: string; readonly biomeId?: string; readonly position: PcgVec3; readonly yawRad?: number; readonly scale?: number; readonly snapToTerrain?: boolean }
  | { readonly kind: "remove"; readonly x: number; readonly z: number; readonly radius: number; readonly assetId?: string }
  | { readonly kind: "move"; readonly x: number; readonly z: number; readonly radius: number; readonly to: PcgVec3; readonly yawRad?: number; readonly scale?: number; readonly assetId?: string; readonly snapToTerrain?: boolean };

export interface PcgScatteredPoint {
  readonly id: string; readonly assetId: string; readonly biomeId: string | null; readonly chunkKey: string;
  readonly position: PcgVec3; readonly normal: PcgVec3; readonly yawRad: number; readonly scale: number;
  readonly matrix: Float32Array; readonly kind: "scatter" | "path" | "post" | "rail" | "deck" | "manual";
  readonly grade?: number; readonly variation: number;
}
export interface PcgCookedChunk {
  readonly chunkKey: string; readonly cx: number; readonly cz: number; readonly bounds: PcgBounds2D;
  readonly upstreamHash: number; readonly cookCount: number; readonly points: readonly PcgScatteredPoint[];
  readonly biomeCounts: Readonly<Record<string, number>>; readonly aabb: Float32Array;
}
export interface PcgMergedAssetBatch {
  readonly assetId: string; readonly instanceCount: number; readonly matrices: Float32Array;
  readonly chunkKeys: readonly string[]; readonly aabb: Float32Array;
}
export interface PcgMergedInstancedResult { readonly batches: Readonly<Record<string, PcgMergedAssetBatch>>; readonly totalInstances: number; readonly checksum: string; }
export interface PcgCookOptions { readonly frameBudgetMs?: number; readonly maxChunks?: number; readonly now?: () => number; }
export interface PcgCookResult {
  readonly chunks: ReadonlyMap<string, PcgCookedChunk>; readonly cookedChunkKeys: readonly string[];
  readonly skippedChunkKeys: readonly string[]; readonly pendingChunkKeys: readonly string[];
  readonly merged: PcgMergedInstancedResult; readonly elapsedMs: number; readonly complete: boolean;
}
export interface PcgBiomeGraphOptions {
  readonly seed?: number; readonly bounds: PcgBounds2D; readonly chunkSize?: number;
  readonly heightAt?: PcgHeightSampler; readonly moistureAt?: PcgMoistureSampler;
  readonly nodes?: readonly PcgNodeDefinition[]; readonly placementEdits?: readonly PcgPlacementEdit[];
}

/** Row-major 3×4 matrix keeping `worldUp` strictly vertical when `alignToNormal === 0`. */
export function buildInstanceMatrix3x4(pos: PcgVec3, yawRad: number, scale: number, normal: PcgVec3 = [0, 1, 0], alignToNormal = 0): Float32Array {
  const c = Math.cos(yawRad), s = Math.sin(yawRad);
  if (alignToNormal <= 1e-6) {
    return Float32Array.from([c * scale, 0, s * scale, pos[0], 0, scale, 0, pos[1], -s * scale, 0, c * scale, pos[2]]);
  }
  const a = Math.max(0, Math.min(1, alignToNormal));
  let ux = normal[0] * a, uy = 1 + (normal[1] - 1) * a, uz = normal[2] * a;
  const uL = Math.hypot(ux, uy, uz) || 1;
  ux /= uL; uy /= uL; uz /= uL;
  let rx = uy * c, ry = uz * s - ux * c, rz = -uy * s;
  const rL = Math.hypot(rx, ry, rz) || 1;
  rx /= rL; ry /= rL; rz /= rL;
  const fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
  return Float32Array.from([rx * scale, ux * scale, fx * scale, pos[0], ry * scale, uy * scale, fy * scale, pos[1], rz * scale, uz * scale, fz * scale, pos[2]]);
}

/** Row-major 3×4 matrix for a terrain-sheared rail: vertical Y meets vertical posts flush while Z shears by grade `dy/hLen`. */
export function buildShearedRailMatrix3x4(p0: PcgVec3, p1: PcgVec3, railWidth: number, railThickness: number): { readonly matrix: Float32Array; readonly midpoint: PcgVec3; readonly grade: number } {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const hLen = Math.hypot(dx, dz);
  const rx = hLen > 1e-8 ? dz / hLen : 1, rz = hLen > 1e-8 ? -dx / hLen : 0;
  const mx = (p0[0] + p1[0]) * 0.5, my = (p0[1] + p1[1]) * 0.5, mz = (p0[2] + p1[2]) * 0.5;
  return {
    matrix: Float32Array.from([rx * railWidth, 0, dx, mx, 0, railThickness, dy, my, rz * railWidth, 0, dz, mz]),
    midpoint: [mx, my, mz],
    grade: hLen > 1e-8 ? dy / hLen : 0
  };
}

function boundsIntersect(a: PcgBounds2D, b: PcgBounds2D): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}
function unionBounds(a: PcgBounds2D, b: PcgBounds2D): PcgBounds2D {
  return { minX: Math.min(a.minX, b.minX), minZ: Math.min(a.minZ, b.minZ), maxX: Math.max(a.maxX, b.maxX), maxZ: Math.max(a.maxZ, b.maxZ) };
}

function validateNode(node: PcgNodeDefinition): void {
  if (!node || typeof node !== "object" || typeof node.id !== "string" || !node.id.trim()) {
    throw new RangeError("PCG node requires a non-empty string id.");
  }
  switch (node.kind) {
    case "heightfieldSample":
      if (node.gridStep !== undefined) assertPos(node.gridStep, `${node.id}.gridStep`); return;
    case "biomeBands":
      if (!Array.isArray(node.bands) || node.bands.length === 0) throw new RangeError(`${node.id}: biomeBands requires >= 1 band.`);
      for (const b of node.bands) {
        if (!b.id.trim()) throw new RangeError(`${node.id}: band id must be non-empty.`);
        assertRange(b.minElevation, b.maxElevation, `${node.id}.${b.id}.elevation`);
        assertRange(b.minSlopeDeg, b.maxSlopeDeg, `${node.id}.${b.id}.slope`, 0, 90);
        assertRange(b.minMoisture, b.maxMoisture, `${node.id}.${b.id}.moisture`);
      }
      return;
    case "poissonScatter":
      if (!node.assetId.trim()) throw new RangeError(`${node.id}: assetId must be non-empty.`);
      assertPos(node.minDistance, `${node.id}.minDistance`);
      if (node.density !== undefined) assertNonNeg(node.density, `${node.id}.density`);
      if (node.maxCandidates !== undefined) assertPos(node.maxCandidates, `${node.id}.maxCandidates`);
      if (node.maxPointsPerChunk !== undefined) assertPos(node.maxPointsPerChunk, `${node.id}.maxPointsPerChunk`);
      if (node.scaleRange) { assertPos(node.scaleRange[0], `${node.id}.scaleRange[0]`); assertRange(node.scaleRange[0], node.scaleRange[1], `${node.id}.scaleRange`); }
      return;
    case "splineRoadCarve":
      assertSpline(node.points, `${node.id}.points`); assertPos(node.halfWidth, `${node.id}.halfWidth`);
      if (node.shoulderWidth !== undefined) assertNonNeg(node.shoulderWidth, `${node.id}.shoulderWidth`);
      if (node.exclusionPadding !== undefined) assertNonNeg(node.exclusionPadding, `${node.id}.exclusionPadding`); return;
    case "waterExclude":
      assertFinite(node.waterLevel, `${node.id}.waterLevel`);
      if (node.shoreMargin !== undefined) assertNonNeg(node.shoreMargin, `${node.id}.shoreMargin`); return;
    case "slopeMoistureFilter":
      assertRange(node.minSlopeDeg, node.maxSlopeDeg, `${node.id}.slope`, 0, 90);
      assertRange(node.minMoisture, node.maxMoisture, `${node.id}.moisture`);
      assertRange(node.minElevation, node.maxElevation, `${node.id}.elevation`);
      if (node.predicate) validatePcgFieldNode(node.predicate, `${node.id}.predicate`); return;
    case "pointScatterOnPath":
      assertSpline(node.points, `${node.id}.points`); assertPos(node.spacing, `${node.id}.spacing`);
      if (!node.assetId.trim()) throw new RangeError(`${node.id}: assetId must be non-empty.`); return;
    case "terrainFittedFence":
      assertSpline(node.points, `${node.id}.points`); assertPos(node.postSpacing, `${node.id}.postSpacing`);
      if (node.postHeight !== undefined) assertPos(node.postHeight, `${node.id}.postHeight`);
      if (node.railCount !== undefined && (!Number.isInteger(node.railCount) || node.railCount < 0)) throw new RangeError(`${node.id}.railCount must be >= 0 integer.`);
      return;
    case "mergeInstancedChunks": return;
    default: throw new RangeError(`Unsupported PCG node kind "${String((node as { kind?: unknown }).kind)}".`);
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Deterministic Hash-Keyed PCG Biome DAG (`PcgBiomeGraph`)                */
/* -------------------------------------------------------------------------- */

interface CarvedRoad { readonly id: string; readonly poly: SampledPolyline; readonly halfWidth: number; readonly shoulderWidth: number; }

export class PcgBiomeGraph {
  readonly seed: number;
  readonly bounds: PcgBounds2D;
  readonly chunkSize: number;

  private heightAt: PcgHeightSampler;
  private moistureAt: PcgMoistureSampler;
  private readonly nodes = new Map<string, PcgNodeDefinition>();
  private readonly exclusionMask = new DualOwnerExclusionMask();
  private readonly cookedChunks = new Map<string, PcgCookedChunk>();
  private readonly pendingDirty = new Set<string>();
  private readonly edits: PcgPlacementEdit[] = [];
  private carvedRoads: CarvedRoad[] = [];
  private heightVer = 1; private moistureVer = 1; private editsVer = 1; private graphVer = 1;

  constructor(options: PcgBiomeGraphOptions) {
    if (!options || typeof options !== "object") throw new RangeError("PcgBiomeGraph requires an options object.");
    const seed = options.seed ?? 1337;
    assertFinite(seed, "PcgBiomeGraph.seed"); assertBounds(options.bounds, "PcgBiomeGraph.bounds");
    const chunkSize = options.chunkSize ?? 32;
    assertPos(chunkSize, "PcgBiomeGraph.chunkSize");
    if (options.heightAt !== undefined && typeof options.heightAt !== "function") throw new RangeError("heightAt must be a function.");
    if (options.moistureAt !== undefined && typeof options.moistureAt !== "function") throw new RangeError("moistureAt must be a function.");
    this.seed = seed | 0; this.bounds = { ...options.bounds }; this.chunkSize = chunkSize;
    this.heightAt = options.heightAt ?? (() => 0); this.moistureAt = options.moistureAt ?? (() => 0.5);
    if (options.nodes) for (const n of options.nodes) this.addNode(n);
    if (options.placementEdits) for (const e of options.placementEdits) this.addPlacementEdit(e);
  }

  addNode(node: PcgNodeDefinition): this {
    validateNode(node);
    if (this.nodes.has(node.id)) throw new RangeError(`Duplicate PCG node id "${node.id}".`);
    this.nodes.set(node.id, node); this.graphVer += 1; this.rebuildGlobalConstraints();
    return this;
  }

  updateNode(id: string, nextNode: PcgNodeDefinition): PcgBounds2D {
    const prev = this.nodes.get(id);
    if (!prev) throw new RangeError(`Unknown PCG node id "${id}".`);
    if (nextNode.id !== id) throw new RangeError(`updateNode: id mismatch ("${nextNode.id}" !== "${id}").`);
    validateNode(nextNode);
    let dirty: PcgBounds2D | null = null;
    if (prev.kind === "splineRoadCarve") {
      dirty = this.roadBounds(prev);
      this.exclusionMask.removeBlocker(id);
    } else if (prev.kind === "biomeBands") {
      for (const b of prev.bands) this.exclusionMask.clearBiomeOwner(b.id);
    }
    this.nodes.set(id, nextNode); this.graphVer += 1; this.rebuildGlobalConstraints();
    if (nextNode.kind === "splineRoadCarve") {
      const nb = this.roadBounds(nextNode);
      dirty = dirty ? unionBounds(dirty, nb) : nb;
    }
    return dirty ?? { ...this.bounds };
  }

  removeNode(id: string): boolean {
    if (!this.nodes.delete(id)) return false;
    this.exclusionMask.removeBlocker(id); this.graphVer += 1; this.rebuildGlobalConstraints();
    return true;
  }

  setHeightSampler(heightAt: PcgHeightSampler, dirtyBounds?: PcgBounds2D): this {
    if (typeof heightAt !== "function") throw new RangeError("setHeightSampler requires a function.");
    this.heightAt = heightAt; this.heightVer += 1; this.rebuildGlobalConstraints();
    if (dirtyBounds) for (const k of this.getIntersectingChunkKeys(dirtyBounds)) this.pendingDirty.add(k);
    return this;
  }

  setMoistureSampler(moistureAt: PcgMoistureSampler, dirtyBounds?: PcgBounds2D): this {
    if (typeof moistureAt !== "function") throw new RangeError("setMoistureSampler requires a function.");
    this.moistureAt = moistureAt; this.moistureVer += 1;
    if (dirtyBounds) for (const k of this.getIntersectingChunkKeys(dirtyBounds)) this.pendingDirty.add(k);
    return this;
  }

  addPlacementEdit(edit: PcgPlacementEdit): this {
    if (!edit || typeof edit !== "object") throw new RangeError("addPlacementEdit requires an edit object.");
    if (edit.kind === "add") {
      if (!edit.id.trim() || !edit.assetId.trim()) throw new RangeError("add edit requires non-empty id and assetId.");
      assertFinite(edit.position[0], "edit.x"); assertFinite(edit.position[1], "edit.y"); assertFinite(edit.position[2], "edit.z");
    } else if (edit.kind === "remove" || edit.kind === "move") {
      assertFinite(edit.x, "edit.x"); assertFinite(edit.z, "edit.z"); assertPos(edit.radius, "edit.radius");
    } else {
      throw new RangeError(`Unsupported placement edit kind "${String((edit as { kind?: unknown }).kind)}".`);
    }
    this.edits.push(edit); this.editsVer += 1;
    for (const k of this.getIntersectingChunkKeys(this.editBounds(edit))) this.pendingDirty.add(k);
    return this;
  }

  clearPlacementEdits(): this { this.edits.length = 0; this.editsVer += 1; return this; }
  getPlacementEdits(): readonly PcgPlacementEdit[] { return this.edits; }
  getExclusionMask(): DualOwnerExclusionMask { return this.exclusionMask; }
  compileField(ast: PcgFieldNode, options?: CompilePcgWgslOptions): CompiledPcgWgslResult { return compilePcgFieldToWgsl(ast, options); }

  getChunkKeys(): readonly string[] {
    const minCx = Math.floor(this.bounds.minX / this.chunkSize), maxCx = Math.ceil(this.bounds.maxX / this.chunkSize) - 1;
    const minCz = Math.floor(this.bounds.minZ / this.chunkSize), maxCz = Math.ceil(this.bounds.maxZ / this.chunkSize) - 1;
    const keys: string[] = [];
    for (let cz = minCz; cz <= maxCz; cz++) for (let cx = minCx; cx <= maxCx; cx++) keys.push(`${cx},${cz}`);
    return keys;
  }

  getChunkBounds(chunkKey: string): PcgBounds2D {
    const [cxStr, czStr] = chunkKey.split(",");
    const cx = Number(cxStr), cz = Number(czStr);
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) throw new RangeError(`Invalid chunkKey "${chunkKey}".`);
    return {
      minX: Math.max(this.bounds.minX, cx * this.chunkSize), minZ: Math.max(this.bounds.minZ, cz * this.chunkSize),
      maxX: Math.min(this.bounds.maxX, (cx + 1) * this.chunkSize), maxZ: Math.min(this.bounds.maxZ, (cz + 1) * this.chunkSize)
    };
  }

  getIntersectingChunkKeys(dirtyBounds: PcgBounds2D): readonly string[] {
    assertBounds(dirtyBounds, "dirtyBounds", true);
    return this.getChunkKeys().filter((k) => boundsIntersect(this.getChunkBounds(k), dirtyBounds));
  }

  sampleCarvedHeight(x: number, z: number): number {
    let h = this.heightAt(x, z);
    for (const road of this.carvedRoads) {
      const reach = road.halfWidth + road.shoulderWidth;
      if (x < road.poly.bounds.minX - reach || x > road.poly.bounds.maxX + reach || z < road.poly.bounds.minZ - reach || z > road.poly.bounds.maxZ + reach) continue;
      const { dist, roadY } = distToPolyline2D(road.poly, x, z);
      if (dist <= road.halfWidth) h = roadY;
      else if (road.shoulderWidth > 1e-6 && dist < reach) {
        const t = (dist - road.halfWidth) / road.shoulderWidth;
        h = roadY + (h - roadY) * (t * t * (3 - 2 * t));
      }
    }
    return h;
  }

  sampleNormal(x: number, z: number, eps = 0.5): PcgVec3 {
    const nx = this.sampleCarvedHeight(x - eps, z) - this.sampleCarvedHeight(x + eps, z);
    const nz = this.sampleCarvedHeight(x, z - eps) - this.sampleCarvedHeight(x, z + eps);
    const ny = 2 * eps, l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  sampleSlopeDeg(x: number, z: number, eps = 0.5): number {
    return (Math.acos(Math.max(-1, Math.min(1, this.sampleNormal(x, z, eps)[1]))) * 180) / Math.PI;
  }

  cook(options: PcgCookOptions = {}): PcgCookResult {
    return this.executeCook(this.getChunkKeys(), false, options);
  }

  /** Recook ONLY chunks intersecting `dirtyBounds` within `frameBudgetMs` / `maxChunks`. */
  partialCook(dirtyBounds?: PcgBounds2D | readonly PcgBounds2D[], options: PcgCookOptions = {}): PcgCookResult {
    if (dirtyBounds !== undefined) {
      const list = Array.isArray(dirtyBounds) ? dirtyBounds : [dirtyBounds];
      for (const b of list) for (const k of this.getIntersectingChunkKeys(b)) this.pendingDirty.add(k);
    }
    return this.executeCook(this.getChunkKeys().filter((k) => this.pendingDirty.has(k)), true, options);
  }

  private roadBounds(node: Extract<PcgNodeDefinition, { kind: "splineRoadCarve" }>): PcgBounds2D {
    const poly = sampleSplinePolyline(node.points, node.samplesPerSegment ?? 8);
    const exp = node.halfWidth + (node.shoulderWidth ?? 2) + (node.exclusionPadding ?? 0);
    return { minX: poly.bounds.minX - exp, minZ: poly.bounds.minZ - exp, maxX: poly.bounds.maxX + exp, maxZ: poly.bounds.maxZ + exp };
  }

  private editBounds(e: PcgPlacementEdit): PcgBounds2D {
    if (e.kind === "add") return { minX: e.position[0], minZ: e.position[2], maxX: e.position[0], maxZ: e.position[2] };
    if (e.kind === "remove") return { minX: e.x - e.radius, minZ: e.z - e.radius, maxX: e.x + e.radius, maxZ: e.z + e.radius };
    return { minX: Math.min(e.x - e.radius, e.to[0]), minZ: Math.min(e.z - e.radius, e.to[2]), maxX: Math.max(e.x + e.radius, e.to[0]), maxZ: Math.max(e.z + e.radius, e.to[2]) };
  }

  private inChunk(x: number, z: number, b: PcgBounds2D): boolean {
    const inX = x >= b.minX && (b.maxX >= this.bounds.maxX ? x <= b.maxX : x < b.maxX);
    const inZ = z >= b.minZ && (b.maxZ >= this.bounds.maxZ ? z <= b.maxZ : z < b.maxZ);
    return inX && inZ;
  }

  private rebuildGlobalConstraints(): void {
    this.carvedRoads = [];
    this.exclusionMask.setWaterLevel(null, 0);
    let maxWater: { level: number; margin: number } | null = null;
    for (const node of this.nodes.values()) {
      if (node.kind === "splineRoadCarve") {
        const baked = (node.elevationMode ?? "followTerrain") === "followTerrain"
          ? node.points.map((p): PcgVec3 => [p[0], this.heightAt(p[0], p[2]), p[2]])
          : [...node.points];
        const poly = sampleSplinePolyline(baked, node.samplesPerSegment ?? 8);
        this.carvedRoads.push({ id: node.id, poly, halfWidth: node.halfWidth, shoulderWidth: node.shoulderWidth ?? 2 });
        this.exclusionMask.registerSplineBlocker(node.id, node.blockerKind ?? "road", baked, node.halfWidth, node.exclusionPadding ?? 0, node.samplesPerSegment ?? 8);
      } else if (node.kind === "waterExclude") {
        const margin = node.shoreMargin ?? 0;
        if (!maxWater || node.waterLevel + margin > maxWater.level + maxWater.margin) {
          maxWater = { level: node.waterLevel, margin };
        }
      }
    }
    if (maxWater) this.exclusionMask.setWaterLevel(maxWater.level, maxWater.margin);
  }

  private topologicalSort(): readonly PcgNodeDefinition[] {
    const state = new Map<string, 1 | 2>();
    const order: PcgNodeDefinition[] = [];
    const visit = (id: string): void => {
      const s = state.get(id);
      if (s === 2) return;
      if (s === 1) throw new RangeError(`Cycle detected in PCG DAG at node "${id}".`);
      const node = this.nodes.get(id);
      if (!node) throw new RangeError(`Missing upstream PCG node "${id}".`);
      state.set(id, 1);
      if (node.inputs) for (const dep of node.inputs) visit(dep);
      state.set(id, 2);
      order.push(node);
    };
    for (const id of this.nodes.keys()) visit(id);
    return order;
  }

  private chunkHash(chunkKey: string, ordered: readonly PcgNodeDefinition[]): number {
    const b = this.getChunkBounds(chunkKey);
    const localEdits = this.edits.filter((e) => boundsIntersect(this.editBounds(e), b));
    return hashPcgString(JSON.stringify({
      seed: this.seed, chunkKey, g: this.graphVer, h: this.heightVer, m: this.moistureVer,
      blk: this.exclusionMask.getBlockerVersion(), e: localEdits.length ? this.editsVer : 0,
      ids: ordered.map((n) => n.id), localEdits
    }), this.seed >>> 0);
  }

  private executeCook(targets: readonly string[], forceDirty: boolean, options: PcgCookOptions): PcgCookResult {
    if (options.frameBudgetMs !== undefined) assertPos(options.frameBudgetMs, "frameBudgetMs");
    if (options.maxChunks !== undefined) assertPos(options.maxChunks, "maxChunks");
    const now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    const t0 = now(), ordered = this.topologicalSort(), allKeys = this.getChunkKeys(), targetSet = new Set(targets);
    const cookedChunkKeys: string[] = [], skippedChunkKeys: string[] = [];
    const budgetMs = options.frameBudgetMs ?? Infinity, maxChunks = options.maxChunks ?? Infinity;

    for (const key of allKeys) {
      if (!targetSet.has(key)) { if (this.cookedChunks.has(key)) skippedChunkKeys.push(key); continue; }
      const existing = this.cookedChunks.get(key);
      const uHash = this.chunkHash(key, ordered);
      if (!forceDirty && existing && existing.upstreamHash === uHash && !this.pendingDirty.has(key)) {
        skippedChunkKeys.push(key); continue;
      }
      if (cookedChunkKeys.length >= maxChunks || (cookedChunkKeys.length > 0 && now() - t0 >= budgetMs)) {
        this.pendingDirty.add(key); continue;
      }
      this.cookedChunks.set(key, this.cookChunk(key, ordered, uHash, (existing?.cookCount ?? 0) + 1));
      this.pendingDirty.delete(key);
      cookedChunkKeys.push(key);
    }
    const pendingChunkKeys = allKeys.filter((k) => this.pendingDirty.has(k));
    return {
      chunks: new Map(this.cookedChunks), cookedChunkKeys, skippedChunkKeys, pendingChunkKeys,
      merged: this.mergeChunks(), elapsedMs: Math.max(0, now() - t0), complete: pendingChunkKeys.length === 0
    };
  }

  private resolveBiome(bands: readonly PcgBiomeBandDef[], elev: number, slope: number, moist: number): PcgBiomeBandDef | null {
    let best: PcgBiomeBandDef | null = null, bestP = -Infinity;
    for (const b of bands) {
      if (b.minElevation !== undefined && elev < b.minElevation) continue;
      if (b.maxElevation !== undefined && elev > b.maxElevation) continue;
      if (b.minSlopeDeg !== undefined && slope < b.minSlopeDeg) continue;
      if (b.maxSlopeDeg !== undefined && slope > b.maxSlopeDeg) continue;
      if (b.minMoisture !== undefined && moist < b.minMoisture) continue;
      if (b.maxMoisture !== undefined && moist > b.maxMoisture) continue;
      const p = b.priority ?? 0;
      if (!best || p > bestP) { best = b; bestP = p; }
    }
    return best;
  }

  private neighborPoints(chunkKey: string, assetId: string, b: PcgBounds2D, r: number): PcgVec2[] {
    const out: PcgVec2[] = [];
    for (const [k, ch] of this.cookedChunks.entries()) {
      if (k === chunkKey || ch.bounds.maxX < b.minX - r || ch.bounds.minX > b.maxX + r || ch.bounds.maxZ < b.minZ - r || ch.bounds.minZ > b.maxZ + r) continue;
      for (const p of ch.points) if (p.assetId === assetId) out.push([p.position[0], p.position[2]]);
    }
    return out;
  }

  private cookChunk(chunkKey: string, ordered: readonly PcgNodeDefinition[], upstreamHash: number, cookCount: number): PcgCookedChunk {
    const [cxStr, czStr] = chunkKey.split(",");
    const cx = Number(cxStr), cz = Number(czStr), bounds = this.getChunkBounds(chunkKey);
    let bands: readonly PcgBiomeBandDef[] = [];
    const outs = new Map<string, PcgScatteredPoint[]>();
    const biomeCounts: Record<string, number> = {};
    const gather = (n: PcgNodeDefinition): PcgScatteredPoint[] => {
      const res: PcgScatteredPoint[] = [];
      if (n.inputs) for (const d of n.inputs) { const l = outs.get(d); if (l) res.push(...l); }
      return res;
    };

    for (const node of ordered) {
      if (node.kind === "splineRoadCarve" || node.kind === "heightfieldSample" || node.kind === "mergeInstancedChunks") {
        outs.set(node.id, gather(node));
      } else if (node.kind === "biomeBands") {
        bands = node.bands;
        for (const b of node.bands) this.exclusionMask.clearBiomeClaimsInBounds(b.id, bounds);
        outs.set(node.id, gather(node));
      } else if (node.kind === "poissonScatter") {
        outs.set(node.id, [...gather(node), ...this.runPoisson(node, chunkKey, bounds, bands, biomeCounts)]);
      } else if (node.kind === "waterExclude") {
        const lim = node.waterLevel + (node.shoreMargin ?? 0);
        outs.set(node.id, gather(node).filter((p) => p.position[1] > lim));
      } else if (node.kind === "slopeMoistureFilter") {
        const thr = F32(node.threshold ?? 0.5);
        outs.set(node.id, gather(node).filter((p) => {
          const [x, y, z] = p.position;
          const sl = this.sampleSlopeDeg(x, z), mo = this.moistureAt(x, z);
          if (node.minSlopeDeg !== undefined && sl < node.minSlopeDeg) return false;
          if (node.maxSlopeDeg !== undefined && sl > node.maxSlopeDeg) return false;
          if (node.minMoisture !== undefined && mo < node.minMoisture) return false;
          if (node.maxMoisture !== undefined && mo > node.maxMoisture) return false;
          if (node.minElevation !== undefined && y < node.minElevation) return false;
          if (node.maxElevation !== undefined && y > node.maxElevation) return false;
          if (node.predicate) {
            const q = this.exclusionMask.queryPoint(x, z, y, p.biomeId);
            if (evalPcgFieldFast(node.predicate, { x, z, elevation: y, slopeDeg: sl, moisture: mo, splineSdf: q.splineSdf }) < thr) return false;
          }
          return true;
        }));
      } else if (node.kind === "pointScatterOnPath") {
        outs.set(node.id, [...gather(node), ...this.runPathScatter(node, chunkKey, bounds)]);
      } else if (node.kind === "terrainFittedFence") {
        outs.set(node.id, [...gather(node), ...this.runFence(node, chunkKey, bounds)]);
      }
    }

    const mergeNode = [...ordered].reverse().find((n) => n.kind === "mergeInstancedChunks");
    let pts: PcgScatteredPoint[];
    if (mergeNode) {
      pts = [...(outs.get(mergeNode.id) ?? [])];
    } else {
      const used = new Set<string>();
      for (const n of ordered) if (n.inputs) for (const d of n.inputs) used.add(d);
      pts = ordered.filter((n) => !used.has(n.id)).flatMap((n) => outs.get(n.id) ?? []);
    }
    pts = this.applyEdits(pts, chunkKey, bounds);

    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of pts) {
      const [px, py, pz] = p.position;
      if (px < minX) minX = px; if (py < minY) minY = py; if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px; if (py > maxY) maxY = py; if (pz > maxZ) maxZ = pz;
    }
    const aabb = pts.length ? Float32Array.from([minX, minY, minZ, maxX, maxY, maxZ]) : Float32Array.from([bounds.minX, 0, bounds.minZ, bounds.maxX, 0, bounds.maxZ]);
    return { chunkKey, cx, cz, bounds, upstreamHash, cookCount, points: pts, biomeCounts, aabb };
  }

  private runPoisson(
    node: Extract<PcgNodeDefinition, { kind: "poissonScatter" }>,
    chunkKey: string, bounds: PcgBounds2D, bands: readonly PcgBiomeBandDef[], biomeCounts: Record<string, number>
  ): PcgScatteredPoint[] {
    const rMin = node.minDistance, rMinSq = rMin * rMin, cell = rMin / Math.SQRT2;
    const w = bounds.maxX - bounds.minX, d = bounds.maxZ - bounds.minZ, area = w * d;
    const cap = node.maxPointsPerChunk ?? (
      node.density !== undefined
        ? (node.density === 0 ? 0 : Math.max(1, Math.floor(area * node.density)))
        : Math.ceil(area / rMinSq)
    );
    if (cap <= 0) return [];
    const kMax = Math.round(node.maxCandidates ?? 24);
    const rng = createPrng(hashPcgString(`${this.seed}:${chunkKey}:${node.id}:${node.seedOffset ?? 0}`));
    const grid = new Map<string, PcgVec2[]>();
    const put = (x: number, z: number): void => {
      const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
      const b = grid.get(k); if (b) b.push([x, z]); else grid.set(k, [[x, z]]);
    };
    const clear = (x: number, z: number): boolean => {
      const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const b = grid.get(`${gx + dx},${gz + dz}`);
        if (!b) continue;
        for (const p of b) if ((x - p[0]) ** 2 + (z - p[1]) ** 2 < rMinSq - 1e-9) return false;
      }
      return true;
    };
    for (const np of this.neighborPoints(chunkKey, node.assetId, bounds, rMin)) put(np[0], np[1]);

    const out: PcgScatteredPoint[] = [], active: PcgVec2[] = [];
    const sMin = node.scaleRange?.[0] ?? 0.85, sMax = node.scaleRange?.[1] ?? 1.15;
    const sink = node.sink ?? 0, align = node.alignToNormal ?? 0;

    const tryAdd = (x: number, z: number): boolean => {
      if (out.length >= cap || x < bounds.minX || x >= bounds.maxX || z < bounds.minZ || z >= bounds.maxZ || !clear(x, z)) return false;
      const y = this.sampleCarvedHeight(x, z), sl = this.sampleSlopeDeg(x, z), mo = this.moistureAt(x, z);
      const band = bands.length ? this.resolveBiome(bands, y, sl, mo) : null;
      if (node.biomeId && bands.length && band?.id !== node.biomeId) return false;
      const biomeId = node.biomeId ?? band?.id ?? null;
      if (this.exclusionMask.isExcluded(x, z, y, biomeId)) return false;
      const normal = this.sampleNormal(x, z), yawRad = rng() * Math.PI * 2, scale = sMin + rng() * (sMax - sMin), variation = rng();
      const pos: PcgVec3 = [x, y - sink, z];
      put(x, z); active.push([x, z]);
      if (biomeId) {
        biomeCounts[biomeId] = (biomeCounts[biomeId] ?? 0) + 1;
        if (band?.exclusionRadius) this.exclusionMask.claimBiomePoint(biomeId, x, z, band.exclusionRadius);
      }
      out.push({ id: `${node.id}:${chunkKey}:${out.length}`, assetId: node.assetId, biomeId, chunkKey, position: pos, normal, yawRad, scale, matrix: buildInstanceMatrix3x4(pos, yawRad, scale, normal, align), kind: "scatter", variation });
      return true;
    };

    const step = Math.max(rMin, Math.min(w, d) * 0.25);
    for (let sz = bounds.minZ; sz < bounds.maxZ && out.length < cap; sz += step) {
      for (let sx = bounds.minX; sx < bounds.maxX && out.length < cap; sx += step) {
        const px = sx + rng() * Math.min(step, bounds.maxX - sx), pz = sz + rng() * Math.min(step, bounds.maxZ - sz);
        if (!tryAdd(px, pz)) continue;
        while (active.length > 0 && out.length < cap) {
          const i = Math.floor(rng() * active.length), base = active[i]!;
          let ok = false;
          for (let k = 0; k < kMax; k++) {
            const ang = rng() * Math.PI * 2, r = rMin * (1 + rng());
            if (tryAdd(base[0] + Math.cos(ang) * r, base[1] + Math.sin(ang) * r)) { ok = true; break; }
          }
          if (!ok) { active[i] = active[active.length - 1]!; active.pop(); }
        }
      }
    }
    return out;
  }

  private runPathScatter(node: Extract<PcgNodeDefinition, { kind: "pointScatterOnPath" }>, chunkKey: string, bounds: PcgBounds2D): PcgScatteredPoint[] {
    const poly = sampleSplinePolyline(node.points, node.samplesPerSegment ?? 8);
    const side = node.side ?? "center", lat = node.lateralOffset ?? (side === "center" ? 0 : 1);
    const offsets = side === "both" ? [-lat, lat] : side === "left" ? [-lat] : side === "right" ? [lat] : [lat];
    const rng = createPrng(hashPcgString(`${this.seed}:${node.id}:path`));
    const sMin = node.scaleRange?.[0] ?? 1, sMax = node.scaleRange?.[1] ?? 1, jit = node.jitter ?? 0;
    const out: PcgScatteredPoint[] = [], count = Math.floor(poly.totalLength / node.spacing) + 1;
    for (let i = 0; i < count; i++) {
      const { point, tangentXZ } = pointAtArcLength(poly, i * node.spacing);
      const rx = tangentXZ[1], rz = -tangentXZ[0];
      for (let oi = 0; oi < offsets.length; oi++) {
        const x = point[0] + rx * offsets[oi]! + (jit > 0 ? (rng() - 0.5) * 2 * jit : 0);
        const z = point[2] + rz * offsets[oi]! + (jit > 0 ? (rng() - 0.5) * 2 * jit : 0);
        const yawRad = node.alignToPath !== false ? Math.atan2(tangentXZ[0], tangentXZ[1]) : rng() * Math.PI * 2;
        const scale = sMin + rng() * (sMax - sMin), variation = rng();
        if (!this.inChunk(x, z, bounds)) continue;
        const pos: PcgVec3 = [x, this.sampleCarvedHeight(x, z), z];
        out.push({ id: `${node.id}:${i}:${oi}`, assetId: node.assetId, biomeId: node.biomeId ?? null, chunkKey, position: pos, normal: [0, 1, 0], yawRad, scale, matrix: buildInstanceMatrix3x4(pos, yawRad, scale), kind: "path", variation });
      }
    }
    return out;
  }

  private runFence(node: Extract<PcgNodeDefinition, { kind: "terrainFittedFence" }>, chunkKey: string, bounds: PcgBounds2D): PcgScatteredPoint[] {
    const poly = sampleSplinePolyline(node.points, node.samplesPerSegment ?? 8);
    const kind = node.structureKind ?? "fence";
    const postAsset = node.postAssetId ?? `${kind}_post`;
    const railAsset = node.railAssetId ?? (kind === "bridge" ? "bridge_deck" : `${kind}_rail`);
    const postH = node.postHeight ?? (kind === "lamps" ? 4.5 : 1.4);
    const railW = node.railWidth ?? (kind === "bridge" ? 4.0 : 0.08), railT = node.railThickness ?? (kind === "bridge" ? 0.3 : 0.1);
    const railCount = kind === "lamps" ? 0 : (node.railCount ?? (kind === "bridge" ? 1 : 2));
    const railHeights = node.railHeights ?? (kind === "bridge" ? [0] : Array.from({ length: railCount }, (_, r) => postH * ((r + 1) / (railCount + 1))));
    const side = node.side ?? "center", lat = node.lateralOffset ?? 0;
    const offsets = side === "both" ? [-lat, lat] : side === "left" ? [-lat] : side === "right" ? [lat] : [lat];
    const postCount = Math.max(2, Math.floor(poly.totalLength / node.postSpacing) + 1);
    const step = poly.totalLength / (postCount - 1);
    const out: PcgScatteredPoint[] = [];

    for (let oi = 0; oi < offsets.length; oi++) {
      const posts: { pos: PcgVec3; yawRad: number }[] = [];
      for (let i = 0; i < postCount; i++) {
        const { point, tangentXZ } = pointAtArcLength(poly, i * step);
        const x = point[0] + tangentXZ[1] * offsets[oi]!, z = point[2] - tangentXZ[0] * offsets[oi]!;
        const pos: PcgVec3 = [x, this.sampleCarvedHeight(x, z), z], yawRad = Math.atan2(tangentXZ[0], tangentXZ[1]);
        posts.push({ pos, yawRad });
        if (this.inChunk(x, z, bounds)) {
          out.push({ id: `${node.id}:post:${oi}:${i}`, assetId: postAsset, biomeId: null, chunkKey, position: pos, normal: [0, 1, 0], yawRad, scale: 1, matrix: buildInstanceMatrix3x4(pos, yawRad, 1), kind: "post", variation: 0 });
        }
      }
      for (let i = 0; i < posts.length - 1; i++) {
        const a = posts[i]!.pos, b = posts[i + 1]!.pos;
        for (let r = 0; r < railHeights.length; r++) {
          const y0 = kind === "bridge" && node.deckElevation !== undefined ? node.deckElevation : a[1] + railHeights[r]!;
          const y1 = kind === "bridge" && node.deckElevation !== undefined ? node.deckElevation : b[1] + railHeights[r]!;
          const sh = buildShearedRailMatrix3x4([a[0], y0, a[2]], [b[0], y1, b[2]], railW, railT);
          if (this.inChunk(sh.midpoint[0], sh.midpoint[2], bounds)) {
            out.push({ id: `${node.id}:rail:${oi}:${i}:${r}`, assetId: railAsset, biomeId: null, chunkKey, position: sh.midpoint, normal: [0, 1, 0], yawRad: posts[i]!.yawRad, scale: 1, matrix: sh.matrix, kind: kind === "bridge" ? "deck" : "rail", grade: sh.grade, variation: 0 });
          }
        }
      }
    }
    return out;
  }

  private applyEdits(points: PcgScatteredPoint[], chunkKey: string, bounds: PcgBounds2D): PcgScatteredPoint[] {
    if (!this.edits.length) return points;
    let list = [...points];
    for (const e of this.edits) {
      if (e.kind === "remove") {
        const rSq = e.radius * e.radius;
        list = list.filter((p) => (e.assetId && p.assetId !== e.assetId) || (p.position[0] - e.x) ** 2 + (p.position[2] - e.z) ** 2 > rSq);
      } else if (e.kind === "move") {
        let best = -1, bestSq = e.radius * e.radius;
        for (let i = 0; i < list.length; i++) {
          const p = list[i]!;
          if (e.assetId && p.assetId !== e.assetId) continue;
          const dSq = (p.position[0] - e.x) ** 2 + (p.position[2] - e.z) ** 2;
          if (dSq <= bestSq) { bestSq = dSq; best = i; }
        }
        if (best >= 0) {
          const prev = list[best]!, y = e.snapToTerrain ? this.sampleCarvedHeight(e.to[0], e.to[2]) : e.to[1];
          const pos: PcgVec3 = [e.to[0], y, e.to[2]], yaw = e.yawRad ?? prev.yawRad, sc = e.scale ?? prev.scale;
          list[best] = { ...prev, position: pos, yawRad: yaw, scale: sc, matrix: buildInstanceMatrix3x4(pos, yaw, sc), kind: "manual" };
        }
      } else if (this.inChunk(e.position[0], e.position[2], bounds)) {
        const y = e.snapToTerrain ? this.sampleCarvedHeight(e.position[0], e.position[2]) : e.position[1];
        const pos: PcgVec3 = [e.position[0], y, e.position[2]], yaw = e.yawRad ?? 0, sc = e.scale ?? 1;
        list.push({ id: `manual:${e.id}`, assetId: e.assetId, biomeId: e.biomeId ?? null, chunkKey, position: pos, normal: [0, 1, 0], yawRad: yaw, scale: sc, matrix: buildInstanceMatrix3x4(pos, yaw, sc), kind: "manual", variation: 0 });
      }
    }
    return list;
  }

  private mergeChunks(): PcgMergedInstancedResult {
    const grouped = new Map<string, { pts: PcgScatteredPoint[]; chunks: Set<string> }>();
    for (const key of [...this.cookedChunks.keys()].sort()) {
      for (const p of this.cookedChunks.get(key)!.points) {
        let g = grouped.get(p.assetId);
        if (!g) { g = { pts: [], chunks: new Set() }; grouped.set(p.assetId, g); }
        g.pts.push(p); g.chunks.add(key);
      }
    }
    const batches: Record<string, PcgMergedAssetBatch> = {};
    let totalInstances = 0, h = 0x811c9dc5;
    for (const assetId of [...grouped.keys()].sort()) {
      const g = grouped.get(assetId)!, matrices = new Float32Array(g.pts.length * 12);
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      h = hashPcgString(assetId, h);
      for (let i = 0; i < g.pts.length; i++) {
        const p = g.pts[i]!; matrices.set(p.matrix, i * 12);
        const [px, py, pz] = p.position;
        if (px < minX) minX = px; if (py < minY) minY = py; if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px; if (py > maxY) maxY = py; if (pz > maxZ) maxZ = pz;
        const dv = new DataView(p.matrix.buffer, p.matrix.byteOffset, 48);
        for (let f = 0; f < 12; f++) h = Math.imul(h ^ dv.getUint32(f * 4, true), 0x01000193) >>> 0;
      }
      batches[assetId] = { assetId, instanceCount: g.pts.length, matrices, chunkKeys: [...g.chunks].sort(), aabb: Float32Array.from([minX, minY, minZ, maxX, maxY, maxZ]) };
      totalInstances += g.pts.length;
    }
    return { batches, totalInstances, checksum: (h >>> 0).toString(16).padStart(8, "0") };
  }
}
