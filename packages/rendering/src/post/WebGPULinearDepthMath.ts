import { RenderDeviceError } from "../RenderDevice";

const MIN_NORMAL_F32 = 1.1754943508222875e-38;
// Reserve 32 f32 relative epsilons for the endpoint interpolation and divide.
const FAR_ARITHMETIC_MARGIN = 2 ** -18;
const PROJECTION_RELATIVE_TOLERANCE = 0.001;

export interface WebGPULinearDepthProjection {
  readonly kind: "perspective" | "orthographic";
  /** Logarithmic depth and shader-authored depth are not supported. */
  readonly mode: "standard" | "reversed";
  /** Clip convention of inverseProjection, before any raster clip remap. */
  readonly clipRange: "minus-one-to-one" | "zero-to-one";
  /** Column-major inverse of the exact projection used for this frame. */
  readonly inverseProjection: readonly number[] | Float32Array;
  readonly nearMeters: number;
  readonly farMeters: number;
  /** The window-depth viewport used for the depth attachment; currently [0, 1]. */
  readonly viewportDepthRange: readonly [number, number];
  readonly clearValue: 0 | 1;
}

export interface PreparedLinearDepthProjection {
  readonly nearValue: number;
  readonly farValue: number;
  readonly maxGeometryDepth: number;
  readonly skyDepth: number;
  readonly clearDepth: 0 | 1;
  readonly perspective: boolean;
  readonly reversed: boolean;
}

function failure(message: string, code = "WEBGPU_LINEAR_DEPTH_INVALID"): never {
  throw new RenderDeviceError(message, code);
}

/** Round a positive finite number toward the selected end of its f32 interval. */
function positiveF32(value: number, direction: "down" | "up"): number {
  const nearest = Math.fround(value);
  if ((direction === "down" && nearest <= value) || (direction === "up" && nearest >= value)) return nearest;
  const bits = new DataView(new ArrayBuffer(4));
  bits.setFloat32(0, nearest, true);
  bits.setUint32(0, bits.getUint32(0, true) + (direction === "up" ? 1 : -1), true);
  return bits.getFloat32(0, true);
}

export function prepareLinearDepthProjection(
  projection: WebGPULinearDepthProjection,
  maxGeometryDepthMeters: number,
  skyDepthMeters: number
): PreparedLinearDepthProjection {
  if (!projection || (projection.kind !== "perspective" && projection.kind !== "orthographic")
    || (projection.mode !== "standard" && projection.mode !== "reversed")
    || (projection.clipRange !== "minus-one-to-one" && projection.clipRange !== "zero-to-one")) {
    failure("Linear depth requires a standard perspective or orthographic projection", "WEBGPU_LINEAR_DEPTH_PROJECTION_UNSUPPORTED");
  }
  if (!Array.isArray(projection.viewportDepthRange) || projection.viewportDepthRange.length !== 2
    || projection.viewportDepthRange[0] !== 0 || projection.viewportDepthRange[1] !== 1
    || projection.clearValue !== (projection.mode === "reversed" ? 0 : 1)) {
    failure("Linear depth requires the matching full viewport depth range and clear value", "WEBGPU_LINEAR_DEPTH_CONVENTION_UNSUPPORTED");
  }
  if (![projection.nearMeters, projection.farMeters, maxGeometryDepthMeters, skyDepthMeters]
    .every(value => typeof value === "number" && Number.isFinite(value) && Number.isFinite(Math.fround(value)))
    || projection.nearMeters < MIN_NORMAL_F32 || projection.farMeters <= projection.nearMeters
    || maxGeometryDepthMeters < MIN_NORMAL_F32 || skyDepthMeters > 100000
    || maxGeometryDepthMeters >= skyDepthMeters
    || Math.fround(maxGeometryDepthMeters) >= Math.fround(skyDepthMeters)) {
    failure("Linear depth requires finite near/far and representably separated geometry and sky bounds", "WEBGPU_LINEAR_DEPTH_RANGE_UNSUPPORTED");
  }

  const inverse = projection.inverseProjection;
  if (!(Array.isArray(inverse) || inverse instanceof Float32Array) || inverse.length !== 16
    || !Array.from(inverse).every(value => typeof value === "number" && Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
    failure("Linear depth requires a finite 4x4 inverse projection", "WEBGPU_LINEAR_DEPTH_PROJECTION_UNSUPPORTED");
  }
  const m = Array.from(inverse, value => Math.fround(value));
  // z and w must not vary with image x or y. This explicitly excludes
  // oblique/custom depth projections rather than estimating their behavior.
  const xyDeterminant = m[0]! * m[5]! - m[4]! * m[1]!;
  if (m[2] !== 0 || m[6] !== 0 || m[3] !== 0 || m[7] !== 0 || !Number.isFinite(xyDeterminant) || xyDeterminant === 0
    || (projection.kind === "perspective" && (m[10] !== 0 || m[11] === 0 || m[14] === 0))
    || (projection.kind === "orthographic" && (m[11] !== 0 || m[10] === 0 || m[15] === 0))) {
    failure("Linear depth does not support oblique, singular or custom projections", "WEBGPU_LINEAR_DEPTH_PROJECTION_UNSUPPORTED");
  }
  const low = projection.clipRange === "minus-one-to-one" ? -1 : 0;
  const nearClip = projection.mode === "reversed" ? 1 : low;
  const farClip = projection.mode === "reversed" ? low : 1;
  const atClip = (z: number): number => -(m[10]! * z + m[14]!) / (m[11]! * z + m[15]!);
  const near = atClip(nearClip), far = atClip(farClip);
  const agrees = (value: number, expected: number): boolean =>
    Number.isFinite(value) && value >= MIN_NORMAL_F32 && Math.abs(value - expected) <= expected * PROJECTION_RELATIVE_TOLERANCE;
  if (!agrees(near, projection.nearMeters) || !agrees(far, projection.farMeters) || far <= near) {
    failure("Linear depth projection endpoints do not match the declared camera convention", "WEBGPU_LINEAR_DEPTH_PROJECTION_UNSUPPORTED");
  }

  // The shaders and target are f32. Round the geometry bound down and the sky
  // sentinel up so neither output crosses its caller-supplied double bound.
  const maxGeometryDepth = positiveF32(maxGeometryDepthMeters, "down");
  const skyDepth = positiveF32(skyDepthMeters, "up");
  const farWithMargin = Math.max(far, projection.farMeters) * (1 + FAR_ARITHMETIC_MARGIN);
  if (!(maxGeometryDepth >= farWithMargin) || !(maxGeometryDepth < skyDepth)) {
    failure("Linear depth geometry bound must cover the finite far plane and f32 arithmetic margin", "WEBGPU_LINEAR_DEPTH_RANGE_UNSUPPORTED");
  }
  const perspective = projection.kind === "perspective";
  const nearValue = Math.fround(perspective ? 1 / near : near);
  const farValue = Math.fround(perspective ? 1 / far : far);
  if (![nearValue, farValue].every(value => Number.isFinite(value) && value >= MIN_NORMAL_F32)) {
    failure("Linear depth coefficients are outside the normal f32 range", "WEBGPU_LINEAR_DEPTH_RANGE_UNSUPPORTED");
  }
  return { nearValue, farValue, maxGeometryDepth, skyDepth, clearDepth: projection.clearValue, perspective, reversed: projection.mode === "reversed" };
}

/**
 * CPU equivalent of the shader's bounded conversion, for source checks.
 * Omit coverageRed only when the caller has the clear-noncollision guarantee.
 */
export function linearizeWebGPUDepthSample(
  rawDepth: number,
  projection: WebGPULinearDepthProjection,
  maxGeometryDepthMeters: number,
  skyDepthMeters: number,
  coverageRed?: number
): number {
  const prepared = prepareLinearDepthProjection(projection, maxGeometryDepthMeters, skyDepthMeters);
  if (coverageRed !== undefined) {
    if (coverageRed === 0) return prepared.skyDepth;
    if (coverageRed !== 1) return 0;
  }
  if (typeof rawDepth !== "number" || !Number.isFinite(rawDepth) || rawDepth < 0 || rawDepth > 1) return 0;
  const depth = Math.fround(rawDepth);
  if (coverageRed === undefined && depth === prepared.clearDepth) return prepared.skyDepth;
  const nearWeight = prepared.reversed ? depth : Math.fround(1 - depth);
  const farWeight = prepared.reversed ? Math.fround(1 - depth) : depth;
  const near = Math.fround(nearWeight * prepared.nearValue);
  const far = Math.fround(farWeight * prepared.farValue);
  const mixed = Math.fround(near + far);
  const metres = prepared.perspective ? Math.fround(1 / mixed) : mixed;
  return Number.isFinite(metres) && metres >= MIN_NORMAL_F32 && metres <= prepared.maxGeometryDepth ? metres : 0;
}
