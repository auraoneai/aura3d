import type { GaussianSplatCloud } from "./GaussianSplatRenderer.js";

type Degree = GaussianSplatCloud["shDegree"];

function coefficientCount(degree: Degree): number {
  if (!Number.isInteger(degree) || degree < 0 || degree > 4) throw new RangeError("unsupported spherical harmonics degree");
  return (degree + 1) ** 2 - 1;
}

/**
 * Pack one splat's PLY f_rest values (all red, then green, then blue)
 * into the renderer's degree-major RGB triples, m increasing from -l to l.
 * Degree zero has no directional values. Use gaussianSplatBaseColor for f_dc.
 */
export function packGaussianSplatBands(degree: Degree, planar: ArrayLike<number>): Float32Array {
  return transposeBands(degree, planar, true);
}

/** Recover one splat's planar PLY f_rest channels from its packed RGB triples. */
export function unpackGaussianSplatBands(degree: Degree, packed: ArrayLike<number>): Float32Array {
  return transposeBands(degree, packed, false);
}

function transposeBands(degree: Degree, source: ArrayLike<number>, pack: boolean): Float32Array {
  const count = coefficientCount(degree);
  if (source.length !== 3 * count) throw new RangeError("incorrect spherical harmonics coefficient count");
  const result = new Float32Array(source.length);
  for (let channel = 0; channel < 3; channel++) {
    for (let k = 0; k < count; k++) {
      const planar = channel * count + k, packed = k * 3 + channel;
      const value = Math.fround(source[pack ? planar : packed]!);
      if (!Number.isFinite(value)) throw new RangeError("coefficient must be finite in float32");
      result[pack ? packed : planar] = value;
    }
  }
  return result;
}

/** Convert a PLY opacity logit to alpha without overflowing the exponential. */
export function gaussianSplatOpacity(logit: number): number {
  if (!Number.isFinite(logit)) throw new RangeError("opacity logit must be finite");
  const e = Math.exp(-Math.abs(logit));
  return logit < 0 ? e / (1 + e) : 1 / (1 + e);
}

/** Convert one splat's RGB degree-zero coefficients to unclamped display colour. */
export function gaussianSplatBaseColor(dc: ArrayLike<number>): [number, number, number] {
  if (dc.length !== 3) throw new RangeError("expected three DC coefficients");
  const channel = (v: number) => {
    if (!Number.isFinite(v)) throw new RangeError("DC coefficient must be finite");
    return 0.5 + v * 0.28209479177387814;
  };
  return [channel(dc[0]!), channel(dc[1]!), channel(dc[2]!)];
}

/** Columns of the rotation matrix, shared with screen-space projection. */
export function gaussianRotationAxes(x: number, y: number, z: number, w: number): number[][] {
  const length = Math.hypot(x, y, z, w);
  if (!Number.isFinite(length) || length < 1e-8) throw new RangeError("rotation must be finite and nonzero");
  x /= length; y /= length; z /= length; w /= length;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]
  ];
}

/** Row-major 3x3 covariance R diag(scale²) Rᵀ, given linear scales and an XYZW quaternion. */
export function gaussianSplatCovariance(scale: ArrayLike<number>, rotation: ArrayLike<number>): Float64Array {
  if (scale.length !== 3 || rotation.length !== 4) throw new RangeError("expected three scales and a quaternion");
  const axes = gaussianRotationAxes(rotation[0]!, rotation[1]!, rotation[2]!, rotation[3]!);
  const out = new Float64Array(9);
  for (let k = 0; k < 3; k++) {
    const s = scale[k]!, axis = axes[k]!;
    if (s < 0 || !Number.isFinite(s * s)) throw new RangeError("invalid splat scale");
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) out[i * 3 + j]! += (axis[i]! * s) * (axis[j]! * s);
    }
  }
  return out;
}
