import { supportedLens } from "../post/LensInputs";
import { RenderDeviceError } from "../RenderDevice";
import type { VertexFormat } from "../VertexFormat";
import type { DofOptions } from "../post/PostGraph";

/** Unsigned normalized colors are bounded even if their buffer is changed on the GPU. */
export function nativeDofVertexColorSupported(format: VertexFormat | undefined): boolean {
  const colors = format?.attributes.filter(attribute => attribute.shaderLocation === 4) ?? [];
  const color = colors[0];
  return colors.length === 1 && color?.semantic === "color" && color.shaderName === "a_color"
    && color.components === 4 && (color.type === "uint8" || color.type === "uint16")
    && color.normalized && !color.integer
    && format!.streams.some(stream => stream.slot === color.bufferSlot && stream.stepMode === "vertex");
}

export interface NormalizedWebGPUDepthOfField {
  readonly focusDistance: number;
  readonly focalLengthMm: number;
  readonly fStop: number;
  readonly sensorHeightMm: number;
  readonly maxBlurPx: number;
  readonly gatherRings: 1 | 2 | 3;
  /** [centre, width, angle rad, 1] in band mode, zeros for the thin lens (the WebGL2 `u_tiltShift`). */
  readonly tiltShift: readonly [number, number, number, number];
}

export interface WebGPUDepthOfFieldValidationInput {
  readonly options: Partial<DofOptions>;
  readonly maxGeometryDepthMeters: number;
  readonly skyDepthMeters: number;
  readonly gatherRings?: 1 | 2 | 3;
  readonly fullCoC?: boolean;
}

function failure(message: string, code = "WEBGPU_DOF_INVALID"): never {
  throw new RenderDeviceError(message, code);
}

export function normalizeWebGPUDepthOfField(input: WebGPUDepthOfFieldValidationInput): NormalizedWebGPUDepthOfField {
  const options = input.options;
  if (!options || typeof options !== "object" || Array.isArray(options)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) {
    failure("Depth-of-field options must be a plain object");
  }
  const allowed = new Set(["focusDistance", "focalLengthMm", "fStop", "sensorHeightMm", "maxBlurPx", "halfRes", "tiltShift"]);
  if (Object.keys(options).some(key => !allowed.has(key))) failure("Unknown depth-of-field option");
  if (options.halfRes !== undefined && options.halfRes !== true) failure("Depth of field supports only half-resolution processing", "WEBGPU_DOF_OPTION_UNSUPPORTED");
  let tiltShift: NormalizedWebGPUDepthOfField["tiltShift"] = [0, 0, 0, 0];
  if (options.tiltShift !== undefined) {
    const tilt = options.tiltShift as { bandCenter?: unknown; bandWidth?: unknown; angleDeg?: unknown } | null;
    if (!tilt || typeof tilt !== "object" || typeof tilt.bandCenter !== "number" || !Number.isFinite(tilt.bandCenter)
      || typeof tilt.bandWidth !== "number" || !Number.isFinite(tilt.bandWidth)
      || (tilt.angleDeg !== undefined && (typeof tilt.angleDeg !== "number" || !Number.isFinite(tilt.angleDeg)))) {
      failure("Depth-of-field tilt-shift requires finite bandCenter, bandWidth and angleDeg", "WEBGPU_DOF_OPTION_UNSUPPORTED");
    }
    // Same clamps as the WebGL2 `dofTiltShiftUniform`.
    tiltShift = [Math.min(1, Math.max(0, tilt.bandCenter)), Math.min(1, Math.max(0, tilt.bandWidth)), ((tilt.angleDeg as number | undefined) ?? 0) * Math.PI / 180, 1];
  }
  if (input.fullCoC !== undefined && input.fullCoC !== false) failure("Depth of field does not support full-resolution CoC", "WEBGPU_DOF_OPTION_UNSUPPORTED");
  const gatherRings = input.gatherRings === undefined ? 3 : input.gatherRings;
  if (gatherRings !== 1 && gatherRings !== 2 && gatherRings !== 3) failure("Depth of field requires 1, 2, or 3 gather rings", "WEBGPU_DOF_OPTION_UNSUPPORTED");
  const focusDistance = options.focusDistance === undefined ? 3 : options.focusDistance;
  const focalLengthMm = options.focalLengthMm === undefined ? 50 : options.focalLengthMm;
  const fStop = options.fStop === undefined ? 2.8 : options.fStop;
  const sensorHeightMm = options.sensorHeightMm === undefined ? 24 : options.sensorHeightMm;
  const maxBlurPx = options.maxBlurPx === undefined ? 16 : options.maxBlurPx;
  if (![focusDistance, focalLengthMm, fStop, sensorHeightMm, maxBlurPx, input.skyDepthMeters, input.maxGeometryDepthMeters]
    .every(value => typeof value === "number" && Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
    failure("Depth-of-field parameters must be finite f32 values");
  }
  // Bound optical arithmetic and sampling work; reject rather than silently
  // approximating configurations outside this first implementation.
  if (!supportedLens(options)) {
    failure("Depth-of-field optical parameters exceed the supported bounds");
  }
  if (input.maxGeometryDepthMeters <= 0 || input.skyDepthMeters > 100000
    || input.maxGeometryDepthMeters >= input.skyDepthMeters
    || Math.fround(input.maxGeometryDepthMeters) >= Math.fround(input.skyDepthMeters)) {
    failure("Depth of field requires geometry strictly before the representable sky threshold", "WEBGPU_DOF_DEPTH_UNSUPPORTED");
  }
  return { focusDistance, focalLengthMm, fStop, sensorHeightMm, maxBlurPx, gatherRings, tiltShift };
}

/** Validate native DoF controls and depth bounds before allocating or submitting GPU work. */
export function validateWebGPUDepthOfFieldOptions(options: Partial<DofOptions>, maxGeometryDepthMeters: number, skyDepthMeters: number): void {
  normalizeWebGPUDepthOfField({ options, maxGeometryDepthMeters, skyDepthMeters });
}
