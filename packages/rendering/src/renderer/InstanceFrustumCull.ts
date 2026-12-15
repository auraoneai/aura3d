/**
 * Per-instance frustum culling for large instanced draws.
 *
 * A 10,000-instance forest submits every instance to the GPU even though a third of them are behind or beside the camera; on a software
 * rasteriser the vertex stage alone for those instances dominates the frame. This compacts the instance matrices (and colours) to the ones
 * whose bounding sphere intersects the view frustum, in draw order, so the draw is pixel-identical and cheaper. It is conservative: the
 * sphere is inflated, and anything it cannot reason about (non-finite matrices, tiny draws) is left to the caller's normal path.
 *
 * The scan and the output are allocation-free in steady state (SI-2): the keep list and the compacted transforms and colours live in
 * module scratch buffers that grow on demand and are reused, so the result arrays are views that stay valid only until the next call.
 * Every consumer in the forward draw copies them synchronously (InstanceBuffer.setMatrices, the uniform pack, createBuffer with data).
 * Before this a 900-slot pool with most slots parked off-screen allocated about 72 KB of fresh arrays per frame.
 */

/** Below this many instances the GPU handles the draw trivially and the scan would cost more than it saves. */
export const MIN_CULLED_INSTANCES = 32;
/** Default conservative inflation of each instance's bounding sphere (covers rounding, mild sway and TAA jitter). */
export const DEFAULT_RADIUS_INFLATION = 1.15;
const RADIUS_INFLATION = DEFAULT_RADIUS_INFLATION;

export interface InstanceFrustumCullInput {
  /** Column-major view-projection of the camera that rasterises this draw (`[-w, w]` GL or `[0, w]` WebGPU / reversed-Z). */
  readonly viewProjection: ArrayLike<number>;
  /** The item's model matrix (column-major), or undefined for identity. */
  readonly modelMatrix?: ArrayLike<number> | undefined;
  /** Local-space AABB of the instanced geometry. */
  readonly bounds: { readonly min: ArrayLike<number>; readonly max: ArrayLike<number> };
  readonly transforms: Float32Array;
  /** Optional per-instance RGBA (4 floats each), compacted alongside. */
  readonly colors?: Float32Array | undefined;
  /** Optional explicit clip-space coordinate system; auto-detected for `[0, 1]` reversed-Z perspective when omitted. */
  readonly coordinateSystem?: "webgl" | "webgpu" | undefined;
  /** Optional explicit reversed-Z flag; auto-detected for `[0, 1]` reversed-Z perspective when omitted. */
  readonly reversedDepth?: boolean | undefined;
  /** Optional multiplicative bounding-sphere inflation (>= 1); defaults to `DEFAULT_RADIUS_INFLATION` (1.15). */
  readonly radiusInflation?: number | undefined;
  /** Optional local-space wind sway amplitude (>= 0) added to the bounding sphere radius before scaling. */
  readonly windAmplitude?: number | undefined;
  /** Optional local-space vertex displacement amplitude (>= 0) added to the bounding sphere radius before scaling. */
  readonly displacementAmplitude?: number | undefined;
}

/**
 * Computes the local-space conservative cull radius for an instanced geometry.
 * Preserves `baseRadius * 1.15` when no wind/displacement amplitude or explicit inflation is provided.
 * Returns `NaN` on invalid inputs so callers fall back conservatively to drawing unculled.
 */
export function resolveInstanceCullRadius(
  bounds: InstanceFrustumCullInput["bounds"],
  options?: Pick<InstanceFrustumCullInput, "radiusInflation" | "windAmplitude" | "displacementAmplitude">
): number {
  const dx = bounds.max[0]! - bounds.min[0]!;
  const dy = bounds.max[1]! - bounds.min[1]!;
  const dz = bounds.max[2]! - bounds.min[2]!;
  if (dx < 0 || dy < 0 || dz < 0) return Number.NaN;
  const baseRadius = Math.hypot(dx, dy, dz) / 2;
  const inflation = options?.radiusInflation ?? RADIUS_INFLATION;
  const wind = options?.windAmplitude ?? 0;
  const displacement = options?.displacementAmplitude ?? 0;
  if (!Number.isFinite(baseRadius) || !Number.isFinite(inflation) || inflation < 1) return Number.NaN;
  if (!Number.isFinite(wind) || wind < 0 || !Number.isFinite(displacement) || displacement < 0) return Number.NaN;
  return (baseRadius + wind + displacement) * inflation;
}

export interface InstanceFrustumCullResult {
  readonly transforms: Float32Array;
  readonly colors?: Float32Array;
  readonly count: number;
  readonly total: number;
}

let keepScratch = new Uint32Array(0);
let transformScratch: Float32Array<ArrayBuffer> = new Float32Array(0);
let colorScratch: Float32Array<ArrayBuffer> = new Float32Array(0);

function grown(current: Float32Array<ArrayBuffer>, length: number): Float32Array<ArrayBuffer> {
  return current.length >= length ? current : new Float32Array(Math.max(length, current.length * 2));
}
const planes = new Float64Array(24);

function detectZeroToOneReversedVp(vp: ArrayLike<number>): boolean {
  const r20 = vp[2]!, r21 = vp[6]!, r22 = vp[10]!, r23 = vp[14]!;
  const r30 = vp[3]!, r31 = vp[7]!, r32 = vp[11]!, r33 = vp[15]!;
  const len3Sq = r30 * r30 + r31 * r31 + r32 * r32;
  if (!(len3Sq > 1e-12)) return false;
  const p22 = -(r20 * r30 + r21 * r31 + r22 * r32) / len3Sq;
  const d0 = r20 + p22 * r30;
  const d1 = r21 + p22 * r31;
  const d2 = r22 + p22 * r32;
  if (d0 * d0 + d1 * d1 + d2 * d2 > 1e-5 * len3Sq * Math.max(1, p22 * p22)) return false;
  const p23 = r23 + p22 * r33;
  return p22 >= -1e-6 && p23 > 1e-9;
}

function extractPlanes(
  vp: ArrayLike<number>,
  coordinateSystem?: "webgl" | "webgpu",
  reversedDepth?: boolean
): boolean {
  if (vp.length < 16) return false;
  // Gribb-Hartmann on a column-major matrix: row i = (m[i], m[4+i], m[8+i], m[12+i]).
  const r = (row: number, col: number): number => vp[col * 4 + row]!;
  const set = (index: number, a: number, b: number, c: number, d: number, allowUnbounded = false): boolean => {
    const length = Math.hypot(a, b, c);
    if (!(length > 1e-12)) {
      if (allowUnbounded && Number.isFinite(d) && d > 0) {
        // Infinite far plane (`0·x + d >= 0` with `d > 0`): always-pass sentinel.
        const o = index * 4;
        planes[o] = 0; planes[o + 1] = 0; planes[o + 2] = 0; planes[o + 3] = Infinity;
        return true;
      }
      return false;
    }
    if (!Number.isFinite(d)) return false;
    const o = index * 4;
    planes[o] = a / length; planes[o + 1] = b / length; planes[o + 2] = c / length; planes[o + 3] = d / length;
    return true;
  };
  for (let i = 0; i < 16; i += 1) if (!Number.isFinite(vp[i]!)) return false;
  const autoReversedZeroToOne =
    coordinateSystem === undefined && reversedDepth === undefined
      ? detectZeroToOneReversedVp(vp)
      : false;
  const resolvedCoord = coordinateSystem ?? (autoReversedZeroToOne ? "webgpu" : "webgl");
  const resolvedReversed = reversedDepth ?? autoReversedZeroToOne;
  // Lower clip boundary (`z >= -w` on WebGL `[-1, 1]`, `z >= 0` on WebGPU `[0, 1]`):
  // - Standard depth: lower = near, upper (`w - z >= 0`) = far.
  // - Reversed depth (`[0, 1]` WebGPU): lower (`r2`) = far (`z_ndc = 0`), upper (`r3 - r2`) = near (`z_ndc = 1`).
  //   Note that when `far === 2 * near` on `[0, 1]` reversed-Z, `r3 + r2` vanishes identically while `r2` and `r3 - r2` remain valid!
  const lower0 = resolvedCoord === "webgpu" ? r(2, 0) : r(3, 0) + r(2, 0);
  const lower1 = resolvedCoord === "webgpu" ? r(2, 1) : r(3, 1) + r(2, 1);
  const lower2 = resolvedCoord === "webgpu" ? r(2, 2) : r(3, 2) + r(2, 2);
  const lower3 = resolvedCoord === "webgpu" ? r(2, 3) : r(3, 3) + r(2, 3);
  const upper0 = r(3, 0) - r(2, 0);
  const upper1 = r(3, 1) - r(2, 1);
  const upper2 = r(3, 2) - r(2, 2);
  const upper3 = r(3, 3) - r(2, 3);
  const nearOk = resolvedReversed
    ? set(4, upper0, upper1, upper2, upper3, false)
    : set(4, lower0, lower1, lower2, lower3, false);
  const farOk = resolvedReversed
    ? set(5, lower0, lower1, lower2, lower3, true)
    : set(5, upper0, upper1, upper2, upper3, true);
  return (
    set(0, r(3, 0) + r(0, 0), r(3, 1) + r(0, 1), r(3, 2) + r(0, 2), r(3, 3) + r(0, 3)) && // left
    set(1, r(3, 0) - r(0, 0), r(3, 1) - r(0, 1), r(3, 2) - r(0, 2), r(3, 3) - r(0, 3)) && // right
    set(2, r(3, 0) + r(1, 0), r(3, 1) + r(1, 1), r(3, 2) + r(1, 2), r(3, 3) + r(1, 3)) && // bottom
    set(3, r(3, 0) - r(1, 0), r(3, 1) - r(1, 1), r(3, 2) - r(1, 2), r(3, 3) - r(1, 3)) && // top
    nearOk &&
    farOk
  );
}

function isIdentity(m: ArrayLike<number> | undefined): boolean {
  if (!m || m.length < 16) return true;
  for (let i = 0; i < 16; i += 1) {
    if (m[i] !== ((i % 5 === 0) ? 1 : 0)) return false;
  }
  return true;
}

/**
 * Returns the visible subset (views into reused scratch, valid until the next call), or null when nothing was culled (or culling does not apply), in which case the caller keeps its originals.
 * A result with `count === 0` means every instance is outside the frustum.
 */
export function cullInstancesToFrustum(input: InstanceFrustumCullInput): InstanceFrustumCullResult | null {
  const { transforms, colors, bounds } = input;
  const total = Math.floor(transforms.length / 16);
  if (total < MIN_CULLED_INSTANCES || transforms.length % 16 !== 0) return null;
  if (colors !== undefined && colors.length < total * 4) return null;
  if (!extractPlanes(input.viewProjection, input.coordinateSystem, input.reversedDepth)) return null;

  const cx = (bounds.min[0]! + bounds.max[0]!) / 2, cy = (bounds.min[1]! + bounds.max[1]!) / 2, cz = (bounds.min[2]! + bounds.max[2]!) / 2;
  const radius = resolveInstanceCullRadius(bounds, input);
  if (!Number.isFinite(radius) || !Number.isFinite(cx + cy + cz)) return null;

  const model = input.modelMatrix;
  const modelIdentity = isIdentity(model);
  const m = model as ArrayLike<number>;
  // Model scale bound for the sphere radius when the model matrix is not identity.
  let modelScale = 1;
  if (!modelIdentity) {
    modelScale = Math.max(
      Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!)
    );
    if (!Number.isFinite(modelScale)) return null;
  }

  if (keepScratch.length < total) keepScratch = new Uint32Array(total);

  let kept = 0;
  for (let i = 0; i < total; i += 1) {
    const o = i * 16;
    const a0 = transforms[o]!, a1 = transforms[o + 1]!, a2 = transforms[o + 2]!;
    const b0 = transforms[o + 4]!, b1 = transforms[o + 5]!, b2 = transforms[o + 6]!;
    const c0 = transforms[o + 8]!, c1 = transforms[o + 9]!, c2 = transforms[o + 10]!;
    // Instance-space centre of the geometry, then (optionally) the model transform.
    let wx = a0 * cx + b0 * cy + c0 * cz + transforms[o + 12]!;
    let wy = a1 * cx + b1 * cy + c1 * cz + transforms[o + 13]!;
    let wz = a2 * cx + b2 * cy + c2 * cz + transforms[o + 14]!;
    const sx2 = a0 * a0 + a1 * a1 + a2 * a2, sy2 = b0 * b0 + b1 * b1 + b2 * b2, sz2 = c0 * c0 + c1 * c1 + c2 * c2;
    let scale = Math.sqrt(sx2 > sy2 ? (sx2 > sz2 ? sx2 : sz2) : (sy2 > sz2 ? sy2 : sz2));
    if (!modelIdentity) {
      const tx = wx, ty = wy, tz = wz;
      wx = m[0]! * tx + m[4]! * ty + m[8]! * tz + m[12]!;
      wy = m[1]! * tx + m[5]! * ty + m[9]! * tz + m[13]!;
      wz = m[2]! * tx + m[6]! * ty + m[10]! * tz + m[14]!;
      scale *= modelScale;
    }
    const r = radius * scale;
    let visible = true;
    // A non-finite centre fails every comparison below, so it is kept (never culled on bad data).
    for (let p = 0; p < 24; p += 4) {
      if (planes[p]! * wx + planes[p + 1]! * wy + planes[p + 2]! * wz + planes[p + 3]! < -r) { visible = false; break; }
    }
    if (!visible) continue;
    keepScratch[kept] = i;
    kept += 1;
  }
  if (kept === total) return null;
  transformScratch = grown(transformScratch, kept * 16);
  const outTransforms = transformScratch.subarray(0, kept * 16);
  let outColors: Float32Array<ArrayBuffer> | undefined;
  if (colors !== undefined) {
    colorScratch = grown(colorScratch, kept * 4);
    outColors = colorScratch.subarray(0, kept * 4);
  }
  for (let k = 0; k < kept; k += 1) {
    const i = keepScratch[k]!;
    for (let j = 0; j < 16; j += 1) outTransforms[k * 16 + j] = transforms[i * 16 + j]!;
    if (outColors !== undefined && colors !== undefined) {
      for (let j = 0; j < 4; j += 1) outColors[k * 4 + j] = colors[i * 4 + j]!;
    }
  }
  return { transforms: outTransforms, ...(outColors ? { colors: outColors } : {}), count: kept, total };
}

/**
 * Compacts matrix-only draws against a fixed GL shadow box. Project the
 * support interval of the geometry's AABB onto each clip axis, in instance
 * space, so even non-uniform scales and shear cannot clip a visible caster.
 * The result is borrowed until the next instance cull.
 */
export function cullInstancesToShadowBox(
  transforms: Float32Array,
  bounds: InstanceFrustumCullInput["bounds"],
  mvp: ArrayLike<number>,
  geometryMatrix: ArrayLike<number>,
  options?: Pick<InstanceFrustumCullInput, "windAmplitude" | "displacementAmplitude">
): Float32Array {
  const affine = (m: ArrayLike<number>, o: number): boolean =>
    m[o + 3] === 0 && m[o + 7] === 0 && m[o + 11] === 0 && m[o + 15] === 1;
  if (!affine(mvp, 0) || !affine(geometryMatrix, 0) || transforms.length % 16 !== 0) return transforms;
  const wind = options?.windAmplitude ?? 0;
  const displacement = options?.displacementAmplitude ?? 0;
  if (!Number.isFinite(wind) || wind < 0 || !Number.isFinite(displacement) || displacement < 0) return transforms;
  const pad = wind + displacement;
  const x = (bounds.min[0]! + bounds.max[0]!) * 0.5;
  const y = (bounds.min[1]! + bounds.max[1]!) * 0.5;
  const z = (bounds.min[2]! + bounds.max[2]!) * 0.5;
  const hx = (bounds.max[0]! - bounds.min[0]!) * 0.5 + pad;
  const hy = (bounds.max[1]! - bounds.min[1]!) * 0.5 + pad;
  const hz = (bounds.max[2]! - bounds.min[2]!) * 0.5 + pad;
  if (!(bounds.max[0]! >= bounds.min[0]! && bounds.max[1]! >= bounds.min[1]! && bounds.max[2]! >= bounds.min[2]!) || !Number.isFinite(hx + hy + hz)) {
    return transforms;
  }
  const g = geometryMatrix;
  const count = transforms.length / 16;
  if (keepScratch.length < count) keepScratch = new Uint32Array(count);
  let kept = 0;
  for (let i = 0; i < count; i += 1) {
    const o = i * 16;
    let outside = false;
    if (affine(transforms, o)) for (let axis = 0; axis < 3; axis += 1) {
      const a = mvp[axis]!, b = mvp[axis + 4]!, c = mvp[axis + 8]!;
      const r0 = a * transforms[o]! + b * transforms[o + 1]! + c * transforms[o + 2]!;
      const r1 = a * transforms[o + 4]! + b * transforms[o + 5]! + c * transforms[o + 6]!;
      const r2 = a * transforms[o + 8]! + b * transforms[o + 9]! + c * transforms[o + 10]!;
      const tx = r0 * g[0]! + r1 * g[1]! + r2 * g[2]!;
      const ty = r0 * g[4]! + r1 * g[5]! + r2 * g[6]!;
      const tz = r0 * g[8]! + r1 * g[9]! + r2 * g[10]!;
      const center = tx * x + ty * y + tz * z + r0 * g[12]! + r1 * g[13]! + r2 * g[14]!
        + a * transforms[o + 12]! + b * transforms[o + 13]! + c * transforms[o + 14]! + mvp[axis + 12]!;
      const radius = Math.abs(tx) * hx + Math.abs(ty) * hy + Math.abs(tz) * hz;
      // Keep a clip-space guard band for rounding in the GPU's matrix multiplication.
      if (Number.isFinite(center + radius) && Math.abs(center) - radius > 1.001) { outside = true; break; }
    }
    if (!outside) keepScratch[kept++] = i;
  }
  if (kept === count) return transforms;
  transformScratch = grown(transformScratch, kept * 16);
  for (let i = 0; i < kept; i += 1) {
    const offset = keepScratch[i]! * 16;
    for (let j = 0; j < 16; j += 1) transformScratch[i * 16 + j] = transforms[offset + j]!;
  }
  return transformScratch.subarray(0, kept * 16);
}
