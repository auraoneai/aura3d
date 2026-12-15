import type { A3DXRSessionLike, A3DXRDepthSensingOptions, A3DXRInputSourceLike, A3DXRTransformLike, WebXRAnchorHandle, WebXRFrameSample, WebXRHitTestSample } from "@aura3d/input";

export type AuraXRMode = "inline" | "immersive-vr" | "immersive-ar";

export type AuraXREventName = keyof AuraXREventMap;
export type AuraXRSessionProvenance = "injected" | "navigator";

export interface AuraXRSessionInit {
  /** Native layer resolution scale. Positive and finite. */
  readonly framebufferScaleFactor?: number;
  /** Per-eye scene layer masks, combined with the authored camera mask. */
  readonly eyeMasks?: Readonly<Partial<Record<"left" | "right" | "none", number>>>;
  /** Rigid transform mapping XR reference space into scene space, column-major. */
  readonly origin?: readonly number[];
  readonly requiredFeatures?: readonly string[];
  readonly optionalFeatures?: readonly string[];
  readonly referenceSpace?: "viewer" | "local" | "local-floor" | "bounded-floor" | "unbounded";
  /** Whether to request a hit-test source in viewer space. */
  readonly hitTest?: boolean;
  /** Request detected plane polygons and poses. */
  readonly planeDetection?: boolean;
  /** Request native anchors. Also request hitTest to place anchors from a hit. */
  readonly anchors?: boolean;
  /** Whether to request an estimated-light probe. */
  readonly lightEstimation?: boolean;
  /** Requested fixed foveation, between 0 and 1. Unavailable support is reported as a warning. */
  readonly foveation?: number;
  /** Request WebXR Layers composition when the renderer supports it. */
  readonly layers?: boolean;
  /** Preferred presentation path. Unsupported preferences retain WebGL stereo or the existing flat renderer. */
  readonly presentation?: "webgl-stereo" | "webgl-multiview" | "webgpu";
  /** Requests depth sensing with an explicit CPU/GPU usage and data-format preference. */
  readonly depthSensing?: A3DXRDepthSensingOptions;
}

/**
 * XR checks for a WebGPU view lease or WebGL framebuffer bridge before
 * starting presentation. Both paths need a persistent viewport.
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
  readonly contextLost?: boolean;
  readonly disposed?: boolean;
  readonly nativeGpuDevice?: unknown;
  readonly xrColorFormat?: string;
  /** Borrow a compositor-owned GPUTextureView for this synchronous draw only. */
  withXRView?(view: unknown, width: number, height: number, draw: () => void): void;
  onDeviceLost?(listener: () => void): () => void;
  setXRDepthOcclusion?(draw: ((gl: WebGL2RenderingContext, reversed: boolean) => void) | undefined): void;
  setExternalFramebuffer?(framebuffer: unknown | null, width: number, height: number): void;
  setViewport?(x: number, y: number, width: number, height: number, options?: { readonly persistent?: boolean }): void;
  resetViewport?(): void;
}

/** What the app resolved for one XR eye; installed per canvas while that eye renders. */
export interface AuraXRViewCamera {
  readonly layerMask?: number;
  readonly generation?: number;
  readonly viewId?: string;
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
  readonly presentation?: {
    readonly requested: NonNullable<AuraXRSessionInit["presentation"]>;
    readonly active: NonNullable<AuraXRSessionInit["presentation"]> | "flat";
    readonly fallbackReason?: string;
  };
  readonly capabilities?: {
    readonly referenceSpace?: string;
    readonly framebufferWidth?: number;
    readonly framebufferHeight?: number;
    readonly requestedFramebufferScaleFactor?: number;
    readonly requestedFoveation?: number;
    readonly effectiveFoveation?: number;
    readonly hitTest: boolean;
    readonly lightEstimation: boolean;
    readonly foveation: boolean;
    readonly layers: boolean;
    readonly depthSensing: "not-requested" | "unavailable" | "unknown" | "cpu-optimized" | "gpu-optimized";
    readonly enabledFeatures?: readonly string[];
  };
}

export interface AuraXRFrameEvent {
  /** XR high-resolution time in milliseconds. */
  readonly time: number;
  readonly viewCount: number;
  /** Completion sample, without borrowed GPU depth textures. */
  readonly sample: WebXRFrameSample;
  readonly provenance: AuraXRSessionProvenance;
}

/**
 * Emitted once per XR frame after the input poses are sampled and before app
 * simulation advances or either eye is drawn, so pose-driven nodes (the input
 * rig, scene helpers) are current when the frame renders. A listener that
 * exits or resets the reference space cancels the rest of that frame.
 */
export interface AuraXRPoseEvent {
  /** XR high-resolution time in milliseconds. */
  readonly time: number;
  /** Native GPU depth textures are borrowed only during this synchronous event. */
  readonly sample: WebXRFrameSample;
  readonly provenance: AuraXRSessionProvenance;
  /** Call synchronously from the pose handler with a hit from this sample. The result's id matches subsequent anchor poses. */
  readonly reflectionCubeMap?: unknown;
  readonly createAnchor?: (hit: WebXRHitTestSample) => Promise<WebXRAnchorHandle>;
}

export interface AuraXREventMap {
  readonly sessionstart: { readonly mode: AuraXRMode; readonly provenance?: AuraXRSessionProvenance };
  readonly sessionend: { readonly mode: AuraXRMode };
  readonly pose?: AuraXRPoseEvent;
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
  readonly isPresenting: boolean;
  readonly mode: AuraXRMode | null;
  /** Latest controller, hand and pose sample (without borrowed GPU textures). Null before the first frame or after a reference-space reset. */
  readonly lastSample: WebXRFrameSample | null;
  isSupported(mode?: AuraXRMode): Promise<boolean>;
  /** Synchronous graphics preflight, separate from browser mode support. */
  canPresent?(init?: AuraXRSessionInit): boolean;
  /** Attach an already granted session. Borrowed sessions are never ended by Aura. */
  attach?(session: A3DXRSessionLike, options: AuraXRSessionInit & { readonly mode: AuraXRMode; readonly ownership: "owned" | "borrowed" }): Promise<AuraXREnterResult>;
  /** Update native clipping distances without changing the app's flat camera. */
  setClipRange?(near: number, far: number): Promise<void>;
  readonly layers?: import("./XRCompositionLayers.js").AuraXRLayers | null;
  /** Eyes available during renderFrame. Empty outside the frame. */
  readonly views?: readonly AuraXRViewCamera[];
  /** Change the XR origin or masks before the next eye pair, including from the pose callback. */
  setViewOptions?(options: Pick<AuraXRSessionInit, "origin" | "eyeMasks">): void;
  /** Current eye while the app draws, null outside renderFrame. */
  readonly currentView?: AuraXRViewCamera | null;
  /** Pulse only the specified active source, identified by its sampled id. */
  pulse?(sourceId: number, intensity?: number, duration?: number): Promise<number>;
  enter(mode?: AuraXRMode, init?: AuraXRSessionInit): Promise<AuraXREnterResult>;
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
