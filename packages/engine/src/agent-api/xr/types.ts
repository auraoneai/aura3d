import type { A3DXRDepthSensingOptions, A3DXRInputSourceLike, A3DXRSessionLike, A3DXRTransformLike, WebXRFrameSample } from "@aura3d/input";

export type AuraXRMode = "inline" | "immersive-vr" | "immersive-ar";

export type AuraXREventName = keyof AuraXREventMap;
export type AuraXRSessionProvenance = "injected" | "navigator";

export type AuraXRCompositionLayer = {
  readonly id: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly transform?: A3DXRTransformLike;
  /** Draw synchronously into the bound, single-view layer framebuffer. */
  readonly draw: (viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }) => void;
  /** Toggle a scene-owned substitute when this layer cannot be presented natively. */
  readonly fallback?: (visible: boolean) => void;
} & (
  | { readonly kind: "quad"; readonly width: number; readonly height: number }
  | { readonly kind: "cylinder"; readonly radius: number; readonly centralAngle: number; readonly aspectRatio: number }
  | { readonly kind: "equirect"; readonly radius: number; readonly centralHorizontalAngle: number; readonly upperVerticalAngle: number; readonly lowerVerticalAngle: number }
);

export interface AuraXRSessionInit {
  readonly requiredFeatures?: readonly string[];
  readonly optionalFeatures?: readonly string[];
  readonly referenceSpace?: "viewer" | "local" | "local-floor" | "bounded-floor" | "unbounded";
  /** Whether to request a hit-test source in viewer space. */
  readonly hitTest?: boolean;
  /** Whether to request an estimated-light probe. */
  readonly lightEstimation?: boolean;
  /** Positive scale requested at layer creation. */
  readonly framebufferScaleFactor?: number;
  /** Requested fixed foveation, between 0 and 1. Unavailable support is reported as a warning. */
  readonly foveation?: number;
  /** Request WebXR Layers composition when the renderer supports it. */
  readonly layers?: boolean;
  /** Requests depth sensing with an explicit CPU/GPU usage and data-format preference. */
  readonly depthSensing?: A3DXRDepthSensingOptions;
}

/**
 * The narrow slice of the render device the XR path needs. Both members are
 * OPTIONAL and capability-checked: a device without them cannot render into
 * an XR framebuffer, and `app.xr.enter()` then refuses to start a session
 * instead of presenting a black headset.
 *
 * Contract a device must honour:
 * - `setExternalFramebuffer(fb, w, h)`: until it is called again with `null`,
 *   frames render into `fb` (an `XRWebGLLayer.framebuffer`) instead of the
 *   canvas default framebuffer, with a backbuffer of `w x h`.
 * - `setViewport(x, y, w, h, { persistent: true })`: a raster sub-rect that
 *   survives `beginFrame` and the post and present passes, because one XR
 *   framebuffer holds every eye side by side. Without `persistent` the device
 *   resets the viewport at `beginFrame`, so the eye would render full-frame.
 * - `resetViewport()`: clears that persistent viewport when the device is
 *   handed back to the canvas path (after every XR frame and at session end).
 *
 * An `XRWebGLLayer` may report `framebuffer === null` (inline sessions and
 * emulators such as iwer): the frame then draws into the canvas default
 * framebuffer, and the per-eye viewports still apply.
 */
export interface AuraXRDeviceBridge {
  setExternalFramebuffer?(framebuffer: unknown | null, width: number, height: number): void;
  setViewport?(x: number, y: number, width: number, height: number, options?: { readonly persistent?: boolean }): void;
  resetViewport?(): void;
}

/** What the app resolved for one XR eye; installed per canvas while that eye renders. */
export interface AuraXRViewCamera {
  readonly eye: "left" | "right" | "none";
  /** World-to-view, column-major 4x4. */
  readonly viewMatrix: readonly number[];
  readonly projectionMatrix: readonly number[];
  /** `projection * view`, column-major 4x4. */
  readonly viewProjectionMatrix: readonly number[];
  /** World-space eye position. */
  readonly eyePosition: readonly [number, number, number];
  readonly viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export interface AuraXREnterResult {
  /** The browser reports the mode as supported. */
  readonly supported: boolean;
  /** A session is now presenting. */
  readonly started: boolean;
  readonly mode: AuraXRMode;
  /** Set when `started` is false. */
  readonly reason?: "no-webxr" | "unsupported" | "already-presenting" | "render-path-unavailable" | "no-webgl-context" | "no-xr-layer" | "session-failed" | "cancelled";
  readonly message?: string;
  readonly warnings: readonly string[];
  readonly provenance?: AuraXRSessionProvenance;
  readonly referenceSpace?: NonNullable<AuraXRSessionInit["referenceSpace"]>;
  /** Native grants, if the browser publishes them. */
  readonly enabledFeatures?: readonly string[];
  readonly presentation?: {
    readonly width: number | null;
    readonly height: number | null;
    readonly foveation: number | null;
  };
  readonly capabilities?: {
    readonly hitTest: boolean;
    readonly lightEstimation: boolean;
    readonly foveation: boolean;
    readonly layers: boolean;
    readonly depthSensing: "not-requested" | "unavailable" | "unknown" | "cpu-optimized" | "gpu-optimized";
  };
}

export interface AuraXRFrameEvent {
  /** XR high-resolution time in milliseconds. */
  readonly time: number;
  readonly viewCount: number;
  readonly sample: WebXRFrameSample;
  readonly provenance: AuraXRSessionProvenance;
}

export interface AuraXREventMap {
  readonly sessionstart: { readonly mode: AuraXRMode; readonly provenance?: AuraXRSessionProvenance };
  readonly sessionend: { readonly mode: AuraXRMode };
  /** Fresh tracking data, before simulation and eye submission. */
  readonly pose: Omit<AuraXRFrameEvent, "viewCount">;
  /** Frame completion, after eye submission. */
  readonly frame: AuraXRFrameEvent;
  readonly error: { readonly code: string; readonly message: string };
  readonly inputsourceschange: { readonly added: readonly A3DXRInputSourceLike[]; readonly removed: readonly A3DXRInputSourceLike[] };
  readonly select: { readonly inputSource?: A3DXRInputSourceLike };
  readonly selectstart: { readonly inputSource?: A3DXRInputSourceLike };
  readonly selectend: { readonly inputSource?: A3DXRInputSourceLike };
  readonly squeeze: { readonly inputSource?: A3DXRInputSourceLike };
  readonly squeezestart: { readonly inputSource?: A3DXRInputSourceLike };
  readonly squeezeend: { readonly inputSource?: A3DXRInputSourceLike };
  readonly visibilitychange: { readonly visibilityState: string };
  readonly reset: { readonly transform?: A3DXRTransformLike };
}

export interface AuraXRRuntime {
  /** Replace the ordered composition layers for the active session. Omitted layers are released. */
  readonly layers?: { set(descriptors: readonly AuraXRCompositionLayer[]): Promise<void> };
  readonly isPresenting: boolean;
  readonly mode: AuraXRMode | null;
  /** The most recent frame's controller, hand and pose sample; null before the first frame and after a reference-space reset until a new frame is sampled. */
  readonly lastSample: WebXRFrameSample | null;
  isSupported(mode?: AuraXRMode): Promise<boolean>;
  /** Check device support and the drawable layer path without requesting a session. */
  preflight?(mode: AuraXRMode, init?: AuraXRSessionInit): Promise<{ readonly supported: boolean; readonly message?: string }>;
  enter(mode?: AuraXRMode, init?: AuraXRSessionInit): Promise<AuraXREnterResult>;
  /** Present an existing session without a new navigator request. Borrowed sessions are never ended by Aura. */
  attach?(session: A3DXRSessionLike, mode: AuraXRMode, init: AuraXRSessionInit & { readonly ownership: "owned" | "borrowed" }): Promise<AuraXREnterResult>;
  exit(): Promise<void>;
  on<K extends AuraXREventName>(event: K, listener: (payload: AuraXREventMap[K]) => void): () => void;
  dispose(): void;
  /**
   * The number that identifies an input source in frame samples
   * (`sample.controllers[i].id`, `sample.hands[i].id`), or undefined when no
   * session is presenting. Use it to match the `inputSource` of a `select` or
   * `squeeze` event to its sampled controller. Optional so that a runtime
   * written against the earlier interface stays valid; the runtime the engine
   * creates always has it.
   *
   * @example
   * import { createAuraApp, scene } from "@aura3d/engine";
   *
   * const runtime = createAuraApp(document.querySelector("canvas")!, { scene: scene() }).xr!;
   * runtime.on("select", ({ inputSource }) => {
   *   const id = inputSource ? runtime.inputSourceId?.(inputSource) : undefined;
   *   const controller = runtime.lastSample?.controllers.find((sampled) => sampled.id === id);
   *   console.log("select from", controller?.handedness);
   * });
   */
  inputSourceId?(inputSource: A3DXRInputSourceLike): number | undefined;
}
