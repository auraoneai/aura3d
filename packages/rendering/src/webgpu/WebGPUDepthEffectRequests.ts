import { RenderDeviceError, type RenderTarget } from "../RenderDevice";

/** Decodes hardware depth to linear view depth, mirroring the WebGL2 v2 depth functions. */
export interface WebGPUDepthDecode {
  readonly near: number;
  readonly far: number;
  readonly mode: "standard" | "reversed" | "logarithmic";
  readonly clipRange: "minus-one-to-one" | "zero-to-one";
  /** Column-major inverse of the frame projection, in the frame's clip convention. */
  readonly inverseProjection: Float32Array;
}

/** One frame of native S4 god rays. `lightUv` is bottom-left uv (WebGL2 convention). */
export interface WebGPUGodRaysRequest {
  readonly shadow?: import("../renderer/GodRayShadow").GodRayShadow & { readonly viewToLight: readonly number[] };
  readonly decode: WebGPUDepthDecode;
  readonly lightUv: readonly [number, number];
  readonly lightClipW: number;
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly decay: number;
  readonly density: number;
  readonly medium: number;
  readonly samples: number;
  readonly frameAnchored: boolean;
}

/** One frame of native S7 object and camera motion blur. */
export interface WebGPUMotionBlurRequest {
  readonly velocity?: RenderTarget;
  readonly velocitySource?: "object" | "override";
  readonly decode: WebGPUDepthDecode;
  /** prevViewProjection · inverse(unjitteredViewProjection), folded in float64. */
  readonly reprojection: Float32Array;
  readonly jitterClip: readonly [number, number];
  /** Authored shutter already scaled by (1/60) / frameTime. */
  readonly shutter: number;
  readonly maxBlurPx: number;
  readonly samples: number;
  readonly tileSize: number;
}

/** Legacy `volumetric-light` options after the CPU kernel's validation. */
export interface WebGPUVolumetricLightUniformInput {
  readonly lightPosition: readonly [number, number];
  readonly color: readonly [number, number, number];
  readonly density: number;
  readonly decay: number;
  readonly weight: number;
  readonly exposure: number;
  readonly samples: number;
  readonly occlusionThreshold: number;
  readonly dither: boolean;
}

/** Same as v2Stages `godRayColor`: non-finite channels fall back to the warm default. */
export function webgpuGodRayColor(color: unknown): [number, number, number] {
  const fallback: [number, number, number] = [1, 0.96, 0.9];
  let rgb: unknown[] | undefined;
  if (Array.isArray(color)) rgb = color;
  else if (color && typeof color === "object") {
    const o = color as { r?: unknown; g?: unknown; b?: unknown };
    rgb = [o.r, o.g, o.b];
  }
  if (!rgb) return fallback;
  return [0, 1, 2].map((i) => (typeof rgb![i] === "number" && Number.isFinite(rgb![i]) ? (rgb![i] as number) : fallback[i]!)) as [number, number, number];
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

type Mat = ArrayLike<number>;

function multiply(a: Mat, b: Mat): number[] {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

/** Column-major 4x4 inverse in float64; null when singular or non-finite. */
export function invertColumnMajor4(m: Mat): number[] | null {
  const a = Array.from({ length: 16 }, (_, i) => m[i]!);
  if (!a.every(Number.isFinite)) return null;
  const inv = new Array<number>(16);
  inv[0] = a[5]! * a[10]! * a[15]! - a[5]! * a[11]! * a[14]! - a[9]! * a[6]! * a[15]! + a[9]! * a[7]! * a[14]! + a[13]! * a[6]! * a[11]! - a[13]! * a[7]! * a[10]!;
  inv[4] = -a[4]! * a[10]! * a[15]! + a[4]! * a[11]! * a[14]! + a[8]! * a[6]! * a[15]! - a[8]! * a[7]! * a[14]! - a[12]! * a[6]! * a[11]! + a[12]! * a[7]! * a[10]!;
  inv[8] = a[4]! * a[9]! * a[15]! - a[4]! * a[11]! * a[13]! - a[8]! * a[5]! * a[15]! + a[8]! * a[7]! * a[13]! + a[12]! * a[5]! * a[11]! - a[12]! * a[7]! * a[9]!;
  inv[12] = -a[4]! * a[9]! * a[14]! + a[4]! * a[10]! * a[13]! + a[8]! * a[5]! * a[14]! - a[8]! * a[6]! * a[13]! - a[12]! * a[5]! * a[10]! + a[12]! * a[6]! * a[9]!;
  inv[1] = -a[1]! * a[10]! * a[15]! + a[1]! * a[11]! * a[14]! + a[9]! * a[2]! * a[15]! - a[9]! * a[3]! * a[14]! - a[13]! * a[2]! * a[11]! + a[13]! * a[3]! * a[10]!;
  inv[5] = a[0]! * a[10]! * a[15]! - a[0]! * a[11]! * a[14]! - a[8]! * a[2]! * a[15]! + a[8]! * a[3]! * a[14]! + a[12]! * a[2]! * a[11]! - a[12]! * a[3]! * a[10]!;
  inv[9] = -a[0]! * a[9]! * a[15]! + a[0]! * a[11]! * a[13]! + a[8]! * a[1]! * a[15]! - a[8]! * a[3]! * a[13]! - a[12]! * a[1]! * a[11]! + a[12]! * a[3]! * a[9]!;
  inv[13] = a[0]! * a[9]! * a[14]! - a[0]! * a[10]! * a[13]! - a[8]! * a[1]! * a[14]! + a[8]! * a[2]! * a[13]! + a[12]! * a[1]! * a[10]! - a[12]! * a[2]! * a[9]!;
  inv[2] = a[1]! * a[6]! * a[15]! - a[1]! * a[7]! * a[14]! - a[5]! * a[2]! * a[15]! + a[5]! * a[3]! * a[14]! + a[13]! * a[2]! * a[7]! - a[13]! * a[3]! * a[6]!;
  inv[6] = -a[0]! * a[6]! * a[15]! + a[0]! * a[7]! * a[14]! + a[4]! * a[2]! * a[15]! - a[4]! * a[3]! * a[14]! - a[12]! * a[2]! * a[7]! + a[12]! * a[3]! * a[6]!;
  inv[10] = a[0]! * a[5]! * a[15]! - a[0]! * a[7]! * a[13]! - a[4]! * a[1]! * a[15]! + a[4]! * a[3]! * a[13]! + a[12]! * a[1]! * a[7]! - a[12]! * a[3]! * a[5]!;
  inv[14] = -a[0]! * a[5]! * a[14]! + a[0]! * a[6]! * a[13]! + a[4]! * a[1]! * a[14]! - a[4]! * a[2]! * a[13]! - a[12]! * a[1]! * a[6]! + a[12]! * a[2]! * a[5]!;
  inv[3] = -a[1]! * a[6]! * a[11]! + a[1]! * a[7]! * a[10]! + a[5]! * a[2]! * a[11]! - a[5]! * a[3]! * a[10]! - a[9]! * a[2]! * a[7]! + a[9]! * a[3]! * a[6]!;
  inv[7] = a[0]! * a[6]! * a[11]! - a[0]! * a[7]! * a[10]! - a[4]! * a[2]! * a[11]! + a[4]! * a[3]! * a[10]! + a[8]! * a[2]! * a[7]! - a[8]! * a[3]! * a[6]!;
  inv[11] = -a[0]! * a[5]! * a[11]! + a[0]! * a[7]! * a[9]! + a[4]! * a[1]! * a[11]! - a[4]! * a[3]! * a[9]! - a[8]! * a[1]! * a[7]! + a[8]! * a[3]! * a[5]!;
  inv[15] = a[0]! * a[5]! * a[10]! - a[0]! * a[6]! * a[9]! - a[4]! * a[1]! * a[10]! + a[4]! * a[2]! * a[9]! + a[8]! * a[1]! * a[6]! - a[8]! * a[2]! * a[5]!;
  const det = a[0]! * inv[0]! + a[1]! * inv[4]! + a[2]! * inv[8]! + a[3]! * inv[12]!;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return null;
  return inv.map((value) => value / det);
}

/** Frame camera fields the native depth stages read (a subset of `FrameCamera`). */
export interface WebGPUDepthEffectCamera {
  readonly projectionMatrix: ArrayLike<number>;
  readonly projectionMatrixInverse?: ArrayLike<number>;
  readonly viewProjectionMatrix: ArrayLike<number>;
  readonly near: number;
  readonly far: number;
  readonly projection: "perspective" | "orthographic";
  readonly position: readonly [number, number, number];
  readonly depth?: { readonly mode: "standard" | "reversed" | "logarithmic"; readonly clipRange: "minus-one-to-one" | "zero-to-one" };
}

/**
 * The depth decode for a frame camera. Same rules as the WebGL2 v2
 * `writeDepthUniforms`: the exact inverse projection when supplied, else an
 * ordinary GL projection rebuilt from near/far (standard -1..1 only).
 */
export function resolveWebGPUDepthDecode(camera: WebGPUDepthEffectCamera): WebGPUDepthDecode {
  const { near, far } = camera;
  const orthographic = camera.projection === "orthographic";
  const depth = camera.depth ?? { mode: "standard" as const, clipRange: "minus-one-to-one" as const };
  if (!Number.isFinite(near) || (!orthographic && near <= 0) || !(far > near)
      || (far !== Infinity && !Number.isFinite(far)) || (orthographic && !Number.isFinite(far))
      || (depth.mode === "logarithmic" && (near <= 0 || !Number.isFinite(far)))) {
    throw new RenderDeviceError("Native depth stages need a valid camera depth range", "POSTPROCESS_DEPTH_RANGE_INVALID", { near, far });
  }
  let inverse: number[] | null = camera.projectionMatrixInverse ? Array.from(camera.projectionMatrixInverse) : null;
  if (!inverse) inverse = invertColumnMajor4(camera.projectionMatrix);
  if (!inverse || inverse.length !== 16 || !inverse.every(Number.isFinite)) {
    throw new RenderDeviceError("Native depth stages need a finite inverse projection", "POSTPROCESS_PROJECTION_INVERSE_INVALID");
  }
  return { near, far, mode: depth.mode, clipRange: depth.clipRange, inverseProjection: Float32Array.from(inverse) };
}

/** Pipeline `godRays` bag fields (a subset of `GodRayOptions`). */
export interface WebGPUGodRaysOptions {
  readonly shadow?: import("../renderer/GodRayShadow").GodRayShadow;
  readonly samples?: number;
  readonly decay?: number;
  readonly weight?: number;
  readonly color?: unknown;
  readonly intensity?: number;
  readonly lightWorld?: readonly [number, number, number];
  readonly lightDirection?: readonly [number, number, number];
  readonly density?: number;
  readonly frameAnchored?: boolean;
  readonly medium?: number;
}

/** Light placement and uniforms exactly as the WebGL2 S4 stage computes them. */
export function resolveWebGPUGodRays(god: WebGPUGodRaysOptions, camera: WebGPUDepthEffectCamera): WebGPUGodRaysRequest {
  const decode = resolveWebGPUDepthDecode(camera);
  const far = camera.far;
  let lightWorld = god.lightWorld;
  if (!lightWorld && god.lightDirection) {
    const d = god.lightDirection;
    const p = camera.position;
    lightWorld = [p[0] + d[0] * far * 2, p[1] + d[1] * far * 2, p[2] + d[2] * far * 2];
  }
  if (!lightWorld) lightWorld = [camera.position[0], camera.position[1] + far, camera.position[2]];
  const vp = camera.viewProjectionMatrix;
  const clipX = vp[0]! * lightWorld[0] + vp[4]! * lightWorld[1] + vp[8]! * lightWorld[2] + vp[12]!;
  const clipY = vp[1]! * lightWorld[0] + vp[5]! * lightWorld[1] + vp[9]! * lightWorld[2] + vp[13]!;
  const clipW = vp[3]! * lightWorld[0] + vp[7]! * lightWorld[1] + vp[11]! * lightWorld[2] + vp[15]!;
  const lightUv: [number, number] = clipW !== 0 ? [(clipX / clipW) * 0.5 + 0.5, (clipY / clipW) * 0.5 + 0.5] : [0.5, 0.5];
  const samples = Math.round(clamp(finiteOr(god.samples, 32), 1, 128));
  const intensity = finiteOr(god.intensity, 0.7);
  const invVP = god.shadow && invertColumnMajor4(camera.viewProjectionMatrix);
  if (god.shadow && !invVP) throw new RenderDeviceError("Shadow shafts require invertible view projection", "POSTPROCESS_PROJECTION_INVERSE_INVALID");
  return {
    ...(god.shadow && invVP ? { shadow: { ...god.shadow, viewToLight: multiply(god.shadow.matrix, multiply(invVP, camera.projectionMatrix)) } } : {}),
    decode,
    lightUv: [finiteOr(lightUv[0], 0.5), finiteOr(lightUv[1], 0.5)],
    lightClipW: finiteOr(clipW, -1),
    color: webgpuGodRayColor(god.color),
    intensity,
    decay: finiteOr(god.decay, 0.94),
    density: typeof god.density === "number" && Number.isFinite(god.density) ? clamp(god.density, 0.05, 1) : 1,
    medium: typeof god.medium === "number" && Number.isFinite(god.medium) ? clamp(god.medium, 0, 1) : 0,
    samples,
    frameAnchored: god.frameAnchored === true
  };
}

/** Pipeline `motionBlur` bag fields (a subset of the v2 `MotionBlurOptions`). */
export interface WebGPUMotionBlurOptions {
  readonly velocity?: RenderTarget;
  readonly timeScale?: number;
  readonly shutter?: number;
  readonly maxBlurPx?: number;
  readonly samples?: number;
  readonly tileSize?: number;
}

/**
 * Camera motion blur from the temporal v2 frame: the reprojection
 * prevVP · inverse(unjitteredVP) folded in float64 (so a static camera is the
 * identity) and the shutter scaled by the nominal 60 Hz frame, as WebGL2 S7.
 */
export function resolveWebGPUMotionBlur(
  mb: WebGPUMotionBlurOptions,
  temporal: { readonly unjittered: ArrayLike<number>; readonly previous: ArrayLike<number>; readonly jitterClip: readonly [number, number]; readonly frameTime: number },
  camera: WebGPUDepthEffectCamera
): WebGPUMotionBlurRequest {
  const decode = resolveWebGPUDepthDecode(camera);
  const inverse = invertColumnMajor4(temporal.unjittered);
  if (!inverse) throw new RenderDeviceError("Motion blur needs an invertible view-projection", "TEMPORAL_INVALID_MATRIX");
  // Read once: a history's matrices are copied at every access.
  const reprojection = multiply(Array.from(temporal.previous), inverse);
  if (!reprojection.every(Number.isFinite)) throw new RenderDeviceError("Motion blur reprojection is not finite", "TEMPORAL_INVALID_MATRIX");
  const samples = Math.round(clamp(finiteOr(mb.samples, 12), 1, 16));
  const tileSize = Math.round(clamp(finiteOr(mb.tileSize, 16), 4, 32));
  const frameScale = finiteOr(mb.shutter, 0.5) * finiteOr(mb.timeScale, 1) * ((1 / 60) / Math.max(finiteOr(temporal.frameTime, 1 / 60), 1e-4));
  return {
    decode,
    ...(mb.velocity ? { velocity: mb.velocity, velocitySource: "override" as const } : {}),
    reprojection: Float32Array.from(reprojection),
    jitterClip: [finiteOr(temporal.jitterClip[0], 0), finiteOr(temporal.jitterClip[1], 0)],
    shutter: clamp(frameScale, -1e10, 1e10),
    maxBlurPx: Math.max(0, finiteOr(mb.maxBlurPx, 32)),
    samples,
    tileSize
  };
}
