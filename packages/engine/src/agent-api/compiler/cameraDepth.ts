import { resolveCameraClipping } from "../RootRuntimeSupport.js";
import type { AuraCameraSpec } from "../nodes/types.js";
import type { DepthCapabilities, DepthConvention, DepthMode, DepthOptions } from "@aura3d/rendering";

function negotiateDepthConvention(options: DepthOptions = {}, capabilities: DepthCapabilities): DepthConvention {
  const requestedMode = options.mode ?? "standard";
  if (requestedMode !== "standard" && requestedMode !== "reversed" && requestedMode !== "logarithmic") {
    throw new RangeError(`Unsupported depth mode: ${String(requestedMode)}.`);
  }
  if (capabilities.clipRange !== "minus-one-to-one" && capabilities.clipRange !== "zero-to-one") {
    throw new RangeError(`Unsupported depth clip range: ${String(capabilities.clipRange)}.`);
  }
  const supported = requestedMode === "standard" || capabilities[requestedMode] === true;
  const fallbackReason = supported ? undefined : `${requestedMode} depth is unavailable in the active rendering pipeline`;
  if (fallbackReason && options.allowFallback !== true) throw new Error(`DEPTH_MODE_UNSUPPORTED: ${fallbackReason}.`);
  const mode = supported ? requestedMode : "standard";
  const reversed = mode === "reversed";
  return Object.freeze({
    requestedMode,
    mode,
    clipRange: capabilities.clipRange,
    clearValue: reversed ? 0 : 1,
    compare: reversed ? "greater-equal" : "less-equal",
    biasSign: reversed ? -1 : 1,
    ...(fallbackReason ? { fallbackReason } : {})
  });
}

/**
 * Production depth is one convention shared by the projection, the depth
 * clear/compare/bias state, every camera-depth consumer and readback.
 *
 * - standard: minus-one-to-one projection, clear 1, compare less-equal.
 * - reversed: the projection maps near to +1 and far to -1 (window depth
 *   near = 1, far = 0), clear 0, compare greater-equal, negated bias. Where
 *   the device rasterizes zero-to-one reversed depth (WebGL2 with
 *   EXT_clip_control) the renderer rebuilds the matching zero-to-one
 *   projection and allocates float depth, and reports precision "full";
 *   elsewhere ordering is correct at "reduced" precision. This static report
 *   cannot know the device; a mounted runtime reports the active value.
 * - logarithmic: standard projection; generated WebGL2 and WebGPU programs
 *   write ln(distance / near) / ln(far / near) as fragment depth, which
 *   disables early depth testing for those draws. Needs finite 0 < near < far.
 */
export function resolveProductionCameraDepth(
  camera: AuraCameraSpec,
  code = "CAMERA_DEPTH_UNSUPPORTED"
): {
  readonly projectionCamera: AuraCameraSpec;
  readonly projectionMetadata: {
    readonly kind: "perspective" | "orthographic";
    readonly near: number;
    readonly far: number;
    readonly mode: DepthMode;
    readonly clipRange: "minus-one-to-one";
  };
  readonly depthConvention: DepthConvention;
} {
  // clipRange is accepted by the projection helper even though it is not yet
  // part of the public camera type; reject unsupported runtime inputs as well.
  const depth: unknown = camera.depth;
  if (depth !== undefined && (depth === null || typeof depth !== "object" || Array.isArray(depth))) {
    throw new RangeError(`${code}: production camera depth must be a depth options object`);
  }
  const requested = depth as { readonly mode?: unknown; readonly clipRange?: unknown; readonly allowFallback?: unknown } | undefined;
  const mode = requested?.mode === undefined ? "standard" : requested.mode;
  if ((mode !== "standard" && mode !== "reversed" && mode !== "logarithmic") ||
      (requested?.clipRange !== undefined && requested.clipRange !== "minus-one-to-one") ||
      (requested?.allowFallback !== undefined && typeof requested.allowFallback !== "boolean")) {
    throw new RangeError(`${code}: production cameras require a standard, reversed or logarithmic mode with minus-one-to-one clip range and valid depth options`);
  }
  // Validate the authored range for every mode; a nonstandard mode never
  // makes an invalid perspective near plane or logarithmic range valid.
  const { near, far } = resolveCameraClipping(camera);
  if (!Number.isFinite(far)) {
    // Typed diagnostic: the scene-level camera accepts an infinite far plane, but the
    // production depth pipeline (clear/compare/bias, readback, fog, linear-depth
    // consumers) is built on a finite far. Use a large finite far (for example 1e5)
    // with depth.mode "reversed" for equivalent precision.
    throw Object.assign(
      new RangeError(`${code}: DEPTH_MODE_UNSUPPORTED: CAMERA_INFINITE_FAR_UNSUPPORTED: production cameras require finite far clipping; use a large finite far with depth mode "reversed"`),
      { code: "CAMERA_INFINITE_FAR_UNSUPPORTED" as const }
    );
  }
  if (mode === "logarithmic" && !(near > 0 && far > near)) {
    throw new RangeError(`${code}: DEPTH_MODE_UNSUPPORTED: logarithmic depth requires finite 0 < near < far`);
  }
  const negotiated = negotiateDepthConvention(
    { mode, allowFallback: requested?.allowFallback === true },
    { clipRange: "minus-one-to-one", reversed: true, logarithmic: true }
  );
  const depthConvention: DepthConvention = Object.freeze({
    ...negotiated,
    ...(mode === "reversed"
      ? { precision: "reduced" as const, precisionReason: "reversed depth precision is negotiated per device: \"full\" needs a zero-to-one reversed projection into float depth (WebGL2 with EXT_clip_control); the mounted renderer reports the active value" }
      : mode === "logarithmic"
        ? { precision: "extended" as const, precisionReason: "logarithmic fragment depth distributes precision by relative distance and disables early depth testing for those draws" }
        : { precision: "standard" as const })
  });
  return {
    // Do not mutate the scene snapshot: it continues to record what was asked.
    projectionCamera: camera,
    projectionMetadata: {
      kind: camera.mode === "orthographic" || camera.mode === "isometric" ? "orthographic" : "perspective",
      near,
      far,
      mode,
      clipRange: "minus-one-to-one"
    },
    depthConvention
  };
}

export function productionCameraProjectionMetadata(
  camera: AuraCameraSpec,
  code = "CAMERA_DEPTH_UNSUPPORTED"
): ReturnType<typeof resolveProductionCameraDepth>["projectionMetadata"] {
  return resolveProductionCameraDepth(camera, code).projectionMetadata;
}

/**
 * Scene queries, picking rays and probe/mirror captures do not share the
 * frame's depth buffer. They use the camera's standard-depth projection,
 * whose x/y projection is identical in every mode.
 */
export function standardDepthCamera(camera: AuraCameraSpec): AuraCameraSpec {
  const mode = camera.depth?.mode;
  if (mode === undefined || mode === "standard") return camera;
  return { ...camera, depth: { ...camera.depth, mode: "standard" } };
}
