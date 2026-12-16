import {
  WebXRSessionController,
  type A3DXRDepthInformationLike,
  type A3DXREventLike,
  type A3DXRFrameLike,
  type A3DXRSessionLike,
  type A3DXRSystemLike,
  type A3DXRViewLike,
  type A3DXRViewportLike,
  type A3DXRWebGLLayerLike,
  type WebXRFrameSample
} from "@aura3d/input";
import type {
  AuraXRDeviceBridge, AuraXREnterResult, AuraXREventMap, AuraXREventName, AuraXRMode,
  AuraXRRuntime, AuraXRSessionInit, AuraXRSessionProvenance, AuraXRViewCamera
} from "./types.js";
import { createXRCompositionLayers, type XRLayerBinding } from "./XRCompositionLayers.js";
import { setXREyeLight } from "./xrLightFrame.js";
import { createXRDepthOcclusion } from "./xrDepth.js";
import { canOpenXRDevicePresentation, openXRDevicePresentation, type XRDevicePresentation } from "./XRDevicePresentation.js";
import { getXRViewCamera, isRigidOrigin, resolveXRView, setXRViewCamera } from "./xrViewOverride.js";

export interface AuraXRLayerInit {
  readonly antialias?: boolean;
  readonly alpha?: boolean;
  readonly depth?: boolean;
  readonly stencil?: boolean;
  readonly framebufferScaleFactor?: number;
}
export type AuraXRLayerConstructor = new (session: A3DXRSessionLike, gl: unknown, init?: AuraXRLayerInit) => A3DXRWebGLLayerLike;
export interface AuraXRProjectionLayerLike { destroy?(): void; fixedFoveation?: number | null; readonly textureWidth?: number; readonly textureHeight?: number }
export interface AuraXRSubImageLike {
  readonly colorTexture: unknown;
  readonly depthStencilTexture?: unknown | null;
  readonly textureWidth: number;
  readonly textureHeight: number;
  readonly viewport: A3DXRViewportLike;
}
export interface AuraXRWebGLBindingLike extends XRLayerBinding {
  getReflectionCubeMap?(probe: unknown): unknown;
  createProjectionLayer(options?: { readonly scaleFactor?: number; readonly textureType?: "texture"; readonly depthFormat?: number }): AuraXRProjectionLayerLike;
  getViewSubImage(layer: AuraXRProjectionLayerLike, view: A3DXRViewLike): AuraXRSubImageLike;
  getDepthInformation?(view: A3DXRViewLike): A3DXRDepthInformationLike | null | undefined;
}
export type AuraXRWebGLBindingConstructor = new (session: A3DXRSessionLike, gl: unknown) => AuraXRWebGLBindingLike;
export interface AuraXRCompositionGL {
  readonly FRAMEBUFFER: number;
  readonly COLOR_ATTACHMENT0: number;
  readonly DEPTH_ATTACHMENT: number;
  readonly DEPTH_COMPONENT24: number;
  readonly TEXTURE_2D: number;
  readonly FRAMEBUFFER_COMPLETE?: number;
  createFramebuffer(): unknown | null;
  deleteFramebuffer(framebuffer: unknown): void;
  bindFramebuffer(target: number, framebuffer: unknown | null): void;
  framebufferTexture2D(target: number, attachment: number, textureTarget: number, texture: unknown | null, level: number): void;
  checkFramebufferStatus?(target: number): number;
}
export interface AuraXRRuntimeOptions {
  readonly key: object;
  readonly defaultPresentation?: () => NonNullable<AuraXRSessionInit["presentation"]>;
  readonly releaseViews?: () => void;
  readonly xr?: A3DXRSystemLike;
  readonly getGL: () => { makeXRCompatible?(): Promise<void> } | undefined;
  readonly layerConstructor?: AuraXRLayerConstructor;
  readonly bindingConstructor?: AuraXRWebGLBindingConstructor;
  readonly layerOptions?: AuraXRLayerInit;
  readonly getDevice: () => AuraXRDeviceBridge | undefined;
  readonly renderFrame: (timeSeconds: number) => void;
  /** Advance app-owned simulation once per XR frame, before drawing either eye.
   * The first delta is zero; later deltas are clamped to 100 ms. When supplied,
   * getTime reads the resulting app clock and setTime is not called. */
  readonly advanceFrame?: (deltaSeconds: number) => void;
  /** Whether the app and renderer that began this frame still own it. */
  readonly isFrameCurrent?: () => boolean;
  readonly pauseLoop?: () => void;
  readonly resumeLoop?: () => void;
  readonly getTime?: () => number;
  readonly setTime?: (seconds: number) => void;
  readonly depthRange?: () => { readonly near?: number; readonly far?: number };
  readonly canvasSize?: () => { readonly width: number; readonly height: number };
}

type Listener<K extends AuraXREventName> = (payload: AuraXREventMap[K]) => void;
type Presentation =
  | { readonly kind: "native"; readonly driver: XRDevicePresentation; readonly layer: XRDevicePresentation["layer"] }
  | { readonly kind: "base"; readonly layer: A3DXRWebGLLayerLike }
  | { readonly kind: "projection"; readonly layer: AuraXRProjectionLayerLike; readonly binding: AuraXRWebGLBindingLike; readonly gl: AuraXRCompositionGL; readonly framebuffer: unknown };
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** An app owns at most one session, including while permission and graphics setup are pending. */
export function createAuraXRRuntime(options: AuraXRRuntimeOptions): AuraXRRuntime {
  const listeners = new Map<AuraXREventName, Set<Listener<AuraXREventName>>>();
  const warned = new Set<string>();
  let gpuLost = false;
  let removeDeviceLoss: (() => void) | undefined;
  let controller: WebXRSessionController | null = null;
  let pending: WebXRSessionController | null = null;
  // A borrowed session must remain leased until any in-flight graphics
  // mutation settles and the caller's render state has been restored.
  let borrowedSetup: Promise<void> | undefined;
  let session: A3DXRSessionLike | null = null;
  let presentation: Presentation | null = null;
  let layers: ReturnType<typeof createXRCompositionLayers> | null = null;
  let depthBinding: AuraXRWebGLBindingLike | null = null;
  let activeMode: AuraXRMode | null = null;
  let activeProvenance: AuraXRSessionProvenance = "navigator";
  let removeNativeListeners: (() => void) | null = null;
  let frameHandle: number | null = null;
  let lastSample: WebXRFrameSample | null = null;
  let firstFrameMs: number | null = null;
  let previousFrameMs: number | null = null;
  let timeBase = 0;
  let disposed = false;
  let entering = false;
  let exiting: Promise<void> | null = null;
  let generation = 0;
  let activeInit: AuraXRSessionInit = {};
  let frameViews: readonly AuraXRViewCamera[] = [];
  const validMasks = (masks: AuraXRSessionInit["eyeMasks"]) => !masks ||
    Object.values(masks).every(value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff);
  let restoreState: (() => Promise<void>) | null = null;
  const occlusion = createXRDepthOcclusion();
  const preflighted = new Set<AuraXRMode>();
  // A native reference-space reset changes the basis of every tracked pose.
  let referenceSpaceEpoch = 0;

  const emit = <K extends AuraXREventName>(event: K, payload: AuraXREventMap[K], current?: () => boolean): void => {
    // A hidden session may stop supplying animation frames altogether.
    if (event === "visibilitychange" && session?.visibilityState === "hidden") {
      lastSample = null;
      previousFrameMs = null;
      setXREyeLight(options.key);
      setXRViewCamera(options.key, undefined);
      options.getDevice()?.setXRDepthOcclusion?.(undefined);
      occlusion.dispose();
    }
    for (const listener of [...(listeners.get(event) ?? [])]) {
      if (current && !current()) break;
      try { (listener as Listener<K>)(payload); } catch { /* listener isolation */ }
    }
  };
  const reportError = (code: string, message: string): void => emit("error", { code, message });
  const warnOnce = (code: string, message: string): void => {
    if (!warned.has(code)) { warned.add(code); reportError(code, message); }
  };
  const xrSystem = (): A3DXRSystemLike | undefined => options.xr ?? (globalThis.navigator as (Navigator & { xr?: A3DXRSystemLike }) | undefined)?.xr;
  const releaseDevice = (): void => {
    const device = options.getDevice();
    try { device?.setXRDepthOcclusion?.(undefined); }
    finally {
      try { device?.resetViewport?.(); }
      finally {
        const size = options.canvasSize?.() ?? { width: 0, height: 0 };
        device?.setExternalFramebuffer?.(null, size.width, size.height);
      }
    }
  };
  const teardown = (expected?: A3DXRSessionLike): void => {
    const ended = session;
    if (!ended || (expected && ended !== expected)) return;
    const mode = activeMode!;
    const oldPresentation = presentation;
    ++referenceSpaceEpoch;
    session = null;
    presentation = null;
    removeDeviceLoss?.();
    removeDeviceLoss = undefined;
    void layers?.dispose();
    layers = null;
    depthBinding = null;
    activeMode = null;
    controller = null;
    lastSample = null;
    if (frameHandle !== null) ended.cancelAnimationFrame?.(frameHandle);
    frameHandle = null;
    removeNativeListeners?.();
    removeNativeListeners = null;
    setXREyeLight(options.key);
    setXRViewCamera(options.key, undefined);
    // WebGPUDevice has already invalidated its borrowed output on loss.
    if (!gpuLost) releaseDevice();
    gpuLost = false;
    occlusion.dispose();
    options.releaseViews?.();
    restoreState = null;
    activeInit = {};
    if (oldPresentation?.kind === "native") oldPresentation.driver.dispose();
    if (oldPresentation?.kind === "projection") {
      oldPresentation.gl.deleteFramebuffer(oldPresentation.framebuffer);
      oldPresentation.layer.destroy?.();
    }
    options.resumeLoop?.();
    emit("sessionend", { mode });
  };
  const appTime = (xrMs: number, current: () => boolean): number => {
    if (firstFrameMs === null) {
      const base = options.getTime?.() ?? 0;
      if (!current()) return base;
      firstFrameMs = xrMs;
      timeBase = base;
    }
    const seconds = timeBase + (xrMs - firstFrameMs) / 1000;
    options.setTime?.(seconds);
    return seconds;
  };
  const advanceAppTime = (xrMs: number, current: () => boolean): number => {
    const previous = previousFrameMs;
    if (previous === null) {
      const rawBase = options.getTime?.() ?? 0;
      const base = Number.isFinite(rawBase) ? rawBase : 0;
      if (!current()) return base;
      timeBase = base;
    }
    previousFrameMs = xrMs;
    // Like the normal app loop, do not allow a long stall to produce an
    // unbounded simulation step. The first frame has no elapsed interval.
    const delta = previous === null || !Number.isFinite(xrMs) || !Number.isFinite(previous)
      ? 0
      : Math.min(0.1, Math.max(0, (xrMs - previous) / 1000));
    options.advanceFrame!(delta);
    if (!current()) return timeBase;
    const updated = options.getTime?.();
    timeBase = typeof updated === "number" && Number.isFinite(updated) ? updated : timeBase + delta;
    return timeBase;
  };
  const schedule = (active: A3DXRSessionLike): void => {
    const owner = generation;
    frameHandle = active.requestAnimationFrame?.((time, frame) => { if (generation === owner && session === active && !exiting) onXRFrame(time, frame); }) ?? null;
  };
  const onXRFrame = (timeMs: number, frame: A3DXRFrameLike): void => {
    const active = session;
    const activeController = controller;
    const surface = presentation;
    if (!active || !activeController || !surface) return;
    const epoch = referenceSpaceEpoch;
    const ownsFrame = (): boolean => session === active && controller === activeController && !exiting && referenceSpaceEpoch === epoch;
    const frameCurrent = (): boolean => {
      if (!ownsFrame() || active.visibilityState === "hidden") return false;
      if (options.isFrameCurrent && !options.isFrameCurrent()) {
        void runtime.exit();
        return false;
      }
      return ownsFrame();
    };
    schedule(active);
    if (!ownsFrame()) return;
    if (active.visibilityState === "hidden") {
      lastSample = null;
      previousFrameMs = null;
      occlusion.dispose();
      return;
    }
    const sampled = activeController.sampleFrame(frame, undefined, depthBinding?.getDepthInformation ? (view) => depthBinding?.getDepthInformation?.(view) : undefined);
    if (!ownsFrame()) return;
    const sample = sampled.camera.tracked ? sampled : {
      ...sampled, light: null, depth: [],
      capabilities: { ...sampled.capabilities, lightEstimation: false, depthSensing: false }
    };
    if (!sample.depth.length) occlusion.dispose();
    lastSample = sample.depth.some((depth) => depth.texture !== null)
      ? { ...sample, depth: sample.depth.map((depth) => ({ ...depth, texture: null })) }
      : sample;
    let reflectionCubeMap: unknown;
    if (sample.light && depthBinding?.getReflectionCubeMap && activeController.hasLightProbe) {
      try { reflectionCubeMap = depthBinding.getReflectionCubeMap(activeController.xrLightProbe); }
      catch (error) { warnOnce("XR_REFLECTION_UNAVAILABLE", errorMessage(error)); }
    }
    let acceptingAnchors = true;
    try {
      emit("pose", {
        time: timeMs, sample, reflectionCubeMap, provenance: activeProvenance,
        createAnchor: (hit) => acceptingAnchors && ownsFrame()
          ? activeController.createAnchor(hit)
          : Promise.reject(new Error("XR anchors must be created during the pose event"))
      }, ownsFrame);
    } finally {
      acceptingAnchors = false;
    }
    if (!ownsFrame() || active.visibilityState === "hidden") return;
    // A simulation frame is independent of the number of eyes (and should
    // still advance if tracking is temporarily lost). The standalone runtime
    // without this hook retains its existing getTime/setTime clock contract.
    let simulationTime: number | undefined;
    if (options.advanceFrame) {
      try {
        simulationTime = advanceAppTime(timeMs, () => ownsFrame() && active.visibilityState !== "hidden");
        if (!frameCurrent()) return;
      } catch (error) {
        reportError("XR_FRAME_UPDATE_FAILED", errorMessage(error));
        void runtime.exit();
        return;
      }
    }
    const referenceSpace = activeController.xrReferenceSpace;
    let views: readonly A3DXRViewLike[] = [];
    try { views = (referenceSpace ? frame.getViewerPose?.(referenceSpace)?.views : undefined) ?? []; }
    catch { /* tracking was lost during the frame */ }
    if (!frameCurrent()) return;
    try { layers?.draw(frame, frameCurrent); }
    catch (error) { warnOnce("XR_LAYER_DRAW_FAILED", errorMessage(error)); }
    if (!frameCurrent()) return;
    let rendered = 0;
    // Snapshot once. A change during the left draw takes effect on the next pair.
    const viewOptions = activeInit;
    const cameras = new Map<A3DXRViewLike, AuraXRViewCamera>();
    const prepare = (view: A3DXRViewLike, viewport: A3DXRViewportLike): void => {
      const { x, y, width, height } = viewport;
      if (!frameCurrent() || !(width > 0 && height > 0)) return;
      if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0) {
        return warnOnce("XR_VIEWPORT_INVALID", "An invalid eye viewport was skipped.");
      }
      const resolved = resolveXRView(view, { x, y, width, height }, viewOptions.origin);
      if (!resolved) return warnOnce("XR_VIEW_MATRICES_INVALID", "An XRView had missing or non-finite matrices; that eye was skipped.");
      const index = views.slice(0, views.indexOf(view)).filter(other => (other.eye ?? "none") === resolved.eye).length;
      const viewId = `${epoch}/${surface.kind}/${resolved.eye}/${index}`;
      cameras.set(view, { ...resolved, layerMask: viewOptions.eyeMasks?.[resolved.eye], generation: epoch, viewId });
    };
    const draw = (view: A3DXRViewLike, seconds: number): void => {
      const camera = cameras.get(view);
      if (!frameCurrent() || !camera) return;
      const device = options.getDevice();
      try {
        frameViews = [...cameras.values()];
        setXRViewCamera(options.key, camera);
        setXREyeLight(options.key, sample.light, reflectionCubeMap);
        device?.setXRDepthOcclusion?.(occlusion.forEye(sample.depth, camera));
        if (!frameCurrent()) return;
        options.renderFrame(seconds);
        rendered++;
      } finally {
        frameViews = [];
        setXREyeLight(options.key);
        setXRViewCamera(options.key, undefined);
        device?.setXRDepthOcclusion?.(undefined);
      }
    };
    if (views.length && surface.kind === "native") {
      try {
        const seconds = simulationTime ?? appTime(timeMs, frameCurrent);
        if (frameCurrent()) {
          const valid = views.filter(view => resolveXRView(view, { x: 0, y: 0, width: 1, height: 1 }));
          if (valid.length !== views.length) warnOnce("XR_VIEW_MATRICES_INVALID", "An invalid XR eye was skipped.");
          const count = surface.driver.draw(valid, view => draw(view, seconds), viewOptions, prepare, frameCurrent);
          if (rendered) rendered = count;
        }
      } catch (error) {
        reportError("XR_RENDER_FAILED", errorMessage(error));
        void runtime.exit();
        return;
      }
    } else if (views.length > 0 && surface.kind !== "native") {
      const device = options.getDevice();
      if (!frameCurrent()) return;
      if (!device?.setExternalFramebuffer || !device.setViewport) {
        warnOnce("XR_RENDER_PATH_LOST", "The render device no longer exposes setExternalFramebuffer/setViewport; ending the XR session.");
        void runtime.exit();
        return;
      }
      let projectionAttached = false;
      try {
        const seconds = simulationTime ?? appTime(timeMs, frameCurrent);
        if (!frameCurrent()) return;
        const images = new Map<A3DXRViewLike, AuraXRSubImageLike>();
        for (const view of views) {
          if (!frameCurrent()) break;
          if (surface.kind === "base") {
            prepare(view, surface.layer.getViewport?.(view) ?? {
              x: 0, y: 0, width: surface.layer.framebufferWidth ?? 0, height: surface.layer.framebufferHeight ?? 0
            });
          } else {
            const image = surface.binding.getViewSubImage(surface.layer, view);
            images.set(view, image);
            prepare(view, image.viewport);
          }
        }
        for (const [view, camera] of cameras) {
          if (!frameCurrent()) break;
          const framebuffer = surface.kind === "base" ? surface.layer.framebuffer : surface.framebuffer;
          const width = surface.kind === "base" ? surface.layer.framebufferWidth ?? 0 : images.get(view)!.textureWidth;
          const height = surface.kind === "base" ? surface.layer.framebufferHeight ?? 0 : images.get(view)!.textureHeight;
          if (camera.viewport.x + camera.viewport.width > width || camera.viewport.y + camera.viewport.height > height) {
            warnOnce("XR_VIEWPORT_INVALID", "An eye viewport exceeded the reported framebuffer size and was skipped.");
            continue;
          }
          if (surface.kind === "projection") {
            const image = images.get(view)!;
            const gl = surface.gl;
            gl.bindFramebuffer(gl.FRAMEBUFFER, surface.framebuffer);
            if (!frameCurrent()) break;
            projectionAttached = true;
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image.colorTexture, 0);
            if (!frameCurrent()) break;
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, image.depthStencilTexture ?? null, 0);
            if (!frameCurrent()) break;
            if (gl.checkFramebufferStatus && gl.FRAMEBUFFER_COMPLETE !== undefined) {
              const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
              if (!frameCurrent()) break;
              if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error("XR projection framebuffer is incomplete.");
            }
          }
          if (!frameCurrent()) break;
          device.setExternalFramebuffer(framebuffer, width, height);
          if (!frameCurrent()) break;
          device.setViewport(camera.viewport.x, camera.viewport.y, camera.viewport.width, camera.viewport.height, { persistent: true });
          if (!frameCurrent()) break;
          draw(view, seconds);
          if (!frameCurrent()) break;
        }
      } catch (error) {
        reportError("XR_RENDER_FAILED", errorMessage(error));
        void runtime.exit();
        return;
      } finally {
        setXREyeLight(options.key);
        setXRViewCamera(options.key, undefined);
        try {
          if (projectionAttached && surface.kind === "projection" && presentation === surface) {
            const { gl, framebuffer } = surface;
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          }
        } finally { releaseDevice(); }
      }
    }
    if (frameCurrent() && lastSample) emit("frame", { time: timeMs, viewCount: rendered, sample: lastSample, provenance: activeProvenance }, frameCurrent);
  };

  async function enter(mode: AuraXRMode = "immersive-vr", init: AuraXRSessionInit = {}, attachment?: { session: A3DXRSessionLike; ownership: "owned" | "borrowed" }): Promise<AuraXREnterResult> {
      const warnings: string[] = [];
      const provenance: AuraXRSessionProvenance = options.xr || attachment ? "injected" : "navigator";
      const requested = init.presentation ?? options.defaultPresentation?.() ?? "webgl-stereo";
      let fallbackReason = requested === "webgpu"
        ? "No WebGPU XR projection target is available on this render path."
        : requested === "webgl-multiview"
          ? "This renderer submits separate eye passes; multiview is unavailable."
          : undefined;
      const fail = (reason: NonNullable<AuraXREnterResult["reason"]>, message: string): AuraXREnterResult => {
        if (reason !== "cancelled") reportError(`XR_${reason.toUpperCase().replace(/-/g, "_")}`, message);
        return { supported: reason !== "no-webxr" && reason !== "unsupported", started: false, mode, reason, message, warnings, provenance,
          presentation: { requested, active: "flat", fallbackReason: message } };
      };
      if (attachment && attachment.ownership !== "owned" && attachment.ownership !== "borrowed") return fail("session-failed", "XR attachment requires explicit session ownership.");
      if (disposed) return fail("session-failed", "app.xr was disposed.");
      if (session || entering || exiting) return { supported: true, started: false, mode, reason: "already-presenting", warnings, provenance };
      if (init.foveation !== undefined && (!Number.isFinite(init.foveation) || init.foveation < 0 || init.foveation > 1)) return fail("session-failed", "XR foveation must be between 0 and 1.");
      const system = xrSystem();
      if (init.framebufferScaleFactor !== undefined && !(Number.isFinite(init.framebufferScaleFactor) && init.framebufferScaleFactor > 0)) return fail("session-failed", "Invalid XR framebuffer scale.");
      if (!validMasks(init.eyeMasks)) return fail("session-failed", "XR eye masks must be unsigned 32-bit integers.");
      if (init.origin && !isRigidOrigin(init.origin)) return fail("session-failed", "XR origin must be a rigid transform.");
      if (!system && !attachment) return fail("no-webxr", "navigator.xr is not available in this browser.");
      const myGeneration = ++generation;
      entering = true;
      const current = (): boolean => !disposed && generation === myGeneration;
      const cancelled = (): AuraXREnterResult => fail("cancelled", "The pending XR session was cancelled.");
      let next: WebXRSessionController | null = null;
      let restorePending: (() => Promise<void>) | null = null;
      let finishSetup: (() => void) | undefined;
      let nextPresentation: Presentation | null = null;
      try {
        const supported = !!attachment || preflighted.has(mode) || await runtime.isSupported(mode);
        preflighted.delete(mode);
        if (!current()) return cancelled();
        if (!supported) return fail("unsupported", `${mode} is not supported on this device.`);
        const rawDevice = options.getDevice();
        const device = rawDevice && !rawDevice.disposed && !rawDevice.contextLost ? rawDevice : undefined;
        const native = device && requested !== "webgl-stereo" && canOpenXRDevicePresentation(device, requested);
        if (!device || (!native && (typeof device.setExternalFramebuffer !== "function" || typeof device.setViewport !== "function"))) return fail("render-path-unavailable", "The render device cannot draw into an XR framebuffer (it needs setExternalFramebuffer and setViewport). No session was started.");
        const gl = native && requested === "webgpu" && !device.setExternalFramebuffer ? undefined : options.getGL();
        if (!native && !gl) return fail("no-webgl-context", "No WebGL2 context is available to bind an XR layer to.");
        const Layer = options.layerConstructor ?? (globalThis as { XRWebGLLayer?: AuraXRLayerConstructor }).XRWebGLLayer;
        const Binding = options.bindingConstructor ?? (globalThis as { XRWebGLBinding?: AuraXRWebGLBindingConstructor }).XRWebGLBinding;
        if (!native && !Layer && !(init.layers && Binding && isCompositionGL(gl as Partial<AuraXRCompositionGL>))) return fail("no-xr-layer", "No supported XR presentation layer is available in this browser.");

        const optional = [...(init.optionalFeatures ?? [])];
        const includeFeature = (feature: string): void => { if (!init.requiredFeatures?.includes(feature) && !optional.includes(feature)) optional.push(feature); };
        if (init.hitTest) includeFeature("hit-test");
        if (init.planeDetection) includeFeature("plane-detection");
        if (init.anchors) includeFeature("anchors");
        if (init.lightEstimation) includeFeature("light-estimation");
        if (init.layers || native) includeFeature("layers");
        if (native && requested === "webgpu") includeFeature("webgpu");
        if (init.depthSensing) includeFeature("depth-sensing");
        next = new WebXRSessionController({ xr: system, mode, requiredFeatures: init.requiredFeatures, optionalFeatures: optional, referenceSpace: init.referenceSpace, depthSensing: init.depthSensing, leaseOwner: options.key });
        pending = next;
        const started = await next.start(attachment, true);
        if (!current()) return cancelled();
        if (started.busy) return { supported: true, started: false, mode, reason: "already-presenting", warnings, provenance };
        if (!started.started || !next.xrSession) return fail("unsupported", `${mode} could not be started.`);
        warnings.push(...next.warnings);
        const nextSession = next.xrSession;
        if (!nextSession.updateRenderState || !nextSession.requestAnimationFrame) return fail("session-failed", "The XR session cannot present or drive animation frames.");
        if (attachment?.ownership === "borrowed") {
          borrowedSetup = new Promise<void>((resolve) => { finishSetup = resolve; });
          const previous = nextSession.renderState;
          const state = {
            ...(previous?.layers?.length ? { layers: [...previous.layers] } : { baseLayer: previous?.baseLayer ?? null }),
            ...depthOptions({ near: previous?.depthNear, far: previous?.depthFar })
          };
          restorePending = async () => {
            try { await nextSession.updateRenderState?.(state); }
            catch (error) { reportError("XR_RESTORE_FAILED", errorMessage(error)); }
          };
        }
        if (native) {
          try {
            const driver = await openXRDevicePresentation(device, nextSession, requested, init);
            if (!driver && requested === "webgpu") fallbackReason = "The XR session did not grant WebGPU presentation.";
            if (driver) {
              nextPresentation = { kind: "native", driver, layer: driver.layer };
              fallbackReason = undefined;
              const depth = options.depthRange?.();
              if (depth) await nextSession.updateRenderState(depthOptions(depth));
            }
          } catch (error) {
            if (nextPresentation) throw error;
            fallbackReason = errorMessage(error);
          }
          if (!current() || !next.active) return cancelled();
        }
        if (!nextPresentation) {
          if (!gl || !device.setExternalFramebuffer || !device.setViewport) return fail("render-path-unavailable", fallbackReason ?? "No compatible XR graphics path.");
          if (fallbackReason) warnings.push(`${fallbackReason} Using WebGL stereo.`);
          await gl.makeXRCompatible?.();
        }
        if (!current() || !next.active) return cancelled();
        let nextDepthBinding: AuraXRWebGLBindingLike | null = null;
        if (!nextPresentation && init.layers) {
          const compositionGL = gl as Partial<AuraXRCompositionGL>;
          if (Binding && isCompositionGL(compositionGL) && nextSession.updateRenderState) {
            let framebuffer: unknown | null = null;
            let projectionLayer: AuraXRProjectionLayerLike | undefined;
            try {
              const binding = new Binding(nextSession, gl);
              nextDepthBinding = binding;
              projectionLayer = binding.createProjectionLayer({ textureType: "texture", depthFormat: compositionGL.DEPTH_COMPONENT24, ...(init.framebufferScaleFactor ? { scaleFactor: init.framebufferScaleFactor } : {}) });
              framebuffer = compositionGL.createFramebuffer();
              if (!framebuffer) throw new Error("WebGL framebuffer allocation failed");
              await nextSession.updateRenderState({ layers: [projectionLayer], ...depthOptions(options.depthRange?.()) });
              if (!current() || !next.active) return cancelled();
              nextPresentation = { kind: "projection", layer: projectionLayer, binding, gl: compositionGL, framebuffer };
            } catch (error) {
              nextDepthBinding = null;
              if (!current() || !next.active) return cancelled();
              warnings.push(`XR layers unavailable; using a base layer: ${errorMessage(error)}`);
            } finally {
              if (!nextPresentation) {
                if (framebuffer) compositionGL.deleteFramebuffer(framebuffer);
                projectionLayer?.destroy?.();
              }
            }
          } else warnings.push("XR layers unavailable; using a base layer.");
        }
        if (!nextPresentation) {
          if (!Layer) return fail("no-xr-layer", "XR composition layers failed and no base layer is available.");
          const baseLayer = new Layer(nextSession, gl, init.framebufferScaleFactor ? { ...options.layerOptions, framebufferScaleFactor: init.framebufferScaleFactor } : options.layerOptions);
          await nextSession.updateRenderState?.({ baseLayer, ...depthOptions(options.depthRange?.()) });
          if (!current() || !next.active) return cancelled();
          nextPresentation = { kind: "base", layer: baseLayer };
        }
        if ((init.depthSensing || init.lightEstimation) && !nextDepthBinding && gl) {
          if (nextPresentation.kind === "native" && nextPresentation.driver.kind === "webgl-multiview") {
            nextDepthBinding = nextPresentation.driver.binding as AuraXRWebGLBindingLike;
          } else if (Binding) {
            try { nextDepthBinding = new Binding(nextSession, gl); }
            catch (error) { warnings.push(`XR WebGL sensor binding unavailable: ${errorMessage(error)}`); }
          }
        }
        let foveationSupported = false;
        if (init.foveation !== undefined) {
          const target = nextPresentation.layer;
          if (typeof target.fixedFoveation === "number" && Number.isFinite(target.fixedFoveation)) {
            try {
              target.fixedFoveation = init.foveation;
              foveationSupported = typeof target.fixedFoveation === "number" && Math.abs(target.fixedFoveation - init.foveation) < 1e-5;
              if (!foveationSupported) warnings.push(`XR fixed foveation mismatch: requested ${init.foveation}, received ${target.fixedFoveation}.`);
            }
            catch { warnings.push("XR fixed foveation could not be set."); }
          } else warnings.push("XR fixed foveation is unavailable.");
        }
        if (!current() || !next.active) return cancelled();
        // The device may have been lost while awaiting layer or projection setup,
        // before the session's loss listener could be installed.
        if (nextPresentation.kind === "native" && (device.contextLost || device.disposed || device !== options.getDevice())) {
          return fail("render-path-unavailable", "The WebGPU XR device was lost or replaced during projection setup.");
        }
        const glLost = (gl as { isContextLost?(): boolean } | undefined)?.isContextLost?.() === true;
        if (device.contextLost || device.disposed || glLost) {
          return fail("session-failed", "The graphics device was lost during XR layer setup.");
        }
        const effective = nextPresentation.layer.fixedFoveation;
        const width = nextPresentation.kind === "base" ? nextPresentation.layer.framebufferWidth : (nextPresentation.layer as AuraXRProjectionLayerLike).textureWidth;
        const height = nextPresentation.kind === "base" ? nextPresentation.layer.framebufferHeight : (nextPresentation.layer as AuraXRProjectionLayerLike).textureHeight;
        activeInit = { ...init, origin: init.origin?.slice(), eyeMasks: { ...init.eyeMasks } };
        borrowedSetup = undefined;
        finishSetup?.();
        finishSetup = undefined;
        restoreState = restorePending;
        restorePending = null;
        controller = next;
        pending = null;
        session = nextSession;
        presentation = nextPresentation;
        depthBinding = nextDepthBinding;
        layers = createXRCompositionLayers(nextSession, next.xrReferenceSpace!,
          presentation.kind === "base" ? undefined : presentation.layer,
          presentation.kind === "native" ? presentation.driver.binding : nextDepthBinding ?? undefined);
        removeDeviceLoss = device.onDeviceLost?.(() => {
          if (session !== nextSession || controller !== next) return;
          gpuLost = true;
          if (exiting) return;
          reportError("XR_RENDER_PATH_LOST", "The graphics device was lost during XR presentation.");
          void runtime.exit();
        });
        nextPresentation = null;
        activeMode = mode;
        activeProvenance = provenance;
        firstFrameMs = null;
        previousFrameMs = null;
        ++referenceSpaceEpoch;
        lastSample = null;
        const installedController = next;
        const activeEvents = (): boolean => session === nextSession && controller === installedController && !exiting;
        removeNativeListeners = attachEvents(nextSession, next.xrReferenceSpace!, () => teardown(nextSession), (event) => {
          if (!activeEvents()) return;
          ++referenceSpaceEpoch;
          lastSample = null;
          setXREyeLight(options.key);
          setXRViewCamera(options.key, undefined);
          options.getDevice()?.setXRDepthOcclusion?.(undefined);
          occlusion.dispose();
          options.releaseViews?.();
          emit("reset", { transform: event?.transform });
        }, (event, payload) => {
          if (activeEvents()) emit(event, payload);
        });
        options.pauseLoop?.();
        if (!current() || session !== nextSession) return cancelled();
        schedule(nextSession);
        if (!current() || session !== nextSession) return cancelled();
        const usedLayers = presentation.kind !== "base";
        const activePath = presentation.kind === "native" ? presentation.driver.kind : "webgl-stereo";
        emit("sessionstart", { mode, provenance });
        if (!current() || session !== nextSession) return cancelled();
        const depthUsage = !init.depthSensing ? "not-requested" : nextSession.depthUsage ??
          (nextSession.enabledFeatures ? (Array.from(nextSession.enabledFeatures).includes("depth-sensing") ? "unknown" : "unavailable") : "unknown");
        if (depthUsage === "unavailable") warnings.push("XR depth sensing was not granted by the session.");
        if (init.depthSensing && depthUsage !== "unavailable" && !device.setXRDepthOcclusion) {
          warnings.push("This XR renderer cannot apply real-world depth occlusion.");
        } else if (depthUsage === "gpu-optimized" && !depthBinding?.getDepthInformation) {
          warnings.push("XR GPU depth was granted but the graphics binding cannot read it.");
        }
        if (next.hasLightProbe && !depthBinding?.getReflectionCubeMap) {
          warnings.push("XR reflections unavailable. Only the estimated key light and diffuse probe can be sampled.");
        }
        const enabledFeatures = nextSession.enabledFeatures ? Array.from(nextSession.enabledFeatures) : undefined;
        if (enabledFeatures) {
          if (init.planeDetection && !enabledFeatures.includes("plane-detection")) warnings.push("XR plane detection was not granted by the session.");
          if (init.anchors && !enabledFeatures.includes("anchors")) warnings.push("XR anchors were not granted by the session.");
        }
        return { supported: true, started: true, mode, warnings, provenance,
          presentation: { requested, active: activePath, ...(fallbackReason ? { fallbackReason } : {}) },
          capabilities: {
            ...(width && height ? { framebufferWidth: width, framebufferHeight: height } : {}),
            requestedFramebufferScaleFactor: init.framebufferScaleFactor ?? (usedLayers ? 1 : options.layerOptions?.framebufferScaleFactor ?? 1),
            ...(init.foveation !== undefined ? { requestedFoveation: init.foveation } : {}),
            ...(typeof effective === "number" && Number.isFinite(effective) ? { effectiveFoveation: effective } : {}),
            referenceSpace: started.referenceSpace, hitTest: next.xrHitTestSource !== null, lightEstimation: next.hasLightProbe, foveation: foveationSupported, layers: usedLayers, depthSensing: depthUsage,
            ...(enabledFeatures ? { enabledFeatures } : {}) } };
      } catch (error) {
        if (next && controller === next) {
          const startedSession = session;
          await restoreState?.();
          try { await next.end(); } finally { teardown(startedSession ?? undefined); }
        }
        return current() ? fail("session-failed", errorMessage(error)) : cancelled();
      } finally {
        if (restorePending && next?.active) await restorePending();
        if (finishSetup) {
          borrowedSetup = undefined;
          finishSetup();
        }
        if (nextPresentation?.kind === "native") nextPresentation.driver.dispose();
        if (nextPresentation?.kind === "projection") {
          nextPresentation.gl.deleteFramebuffer(nextPresentation.framebuffer);
          nextPresentation.layer.destroy?.();
        }
        if (next && controller !== next) await next.end();
        if (pending === next) pending = null;
        if (generation === myGeneration) entering = false;
      }
  }

  const runtime: AuraXRRuntime = {
    get isPresenting() { return session !== null; },
    get mode() { return activeMode; },
    get lastSample() { return lastSample; },
    async isSupported(mode: AuraXRMode = "immersive-vr") {
      const system = xrSystem();
      if (!system) return false;
      preflighted.delete(mode);
      try {
        const supported = !system.isSessionSupported || await system.isSessionSupported(mode);
        if (supported) preflighted.add(mode);
        return supported;
      } catch { return false; }
    },
    enter,
    attach(session, init) { return enter(init.mode, init, { session, ownership: init.ownership }); },
    get layers() { return layers; },
    get views() { return frameViews; },
    setViewOptions(changes) {
      if (!session || exiting) throw new Error("XR is not presenting.");
      if (changes.origin && !isRigidOrigin(changes.origin)) throw new RangeError("XR origin must be a rigid transform.");
      if (!validMasks(changes.eyeMasks)) throw new RangeError("XR eye masks must be unsigned 32-bit integers.");
      activeInit = {
        ...activeInit,
        ...("origin" in changes ? { origin: changes.origin?.slice() } : {}),
        ...("eyeMasks" in changes ? { eyeMasks: { ...changes.eyeMasks } } : {})
      };
    },
    get currentView() { return getXRViewCamera(options.key) ?? null; },
    async setClipRange(near, far) {
      if (!(Number.isFinite(near) && Number.isFinite(far) && near > 0 && far > near)) throw new RangeError("XR requires 0 < near < far.");
      if (!session || exiting) throw new Error("XR is not presenting.");
      await session.updateRenderState!({ depthNear: near, depthFar: far });
    },
    async pulse(sourceId, intensity, duration) {
      return exiting ? 0 : controller?.pulseHaptics(intensity, duration, sourceId) ?? 0;
    },
    canPresent(init = {}) {
      const device = options.getDevice();
      if (!device || disposed || device.disposed || device.contextLost) return false;
      const requested = init.presentation ?? options.defaultPresentation?.();
      if (requested && requested !== "webgl-stereo" && canOpenXRDevicePresentation(device, requested)) return true;
      if (!device.setExternalFramebuffer || !device.setViewport) return false;
      const gl = options.getGL();
      const globals = globalThis as { XRWebGLLayer?: unknown; XRWebGLBinding?: unknown };
      return !!(gl &&
        (options.layerConstructor || globals.XRWebGLLayer || (init.layers && (options.bindingConstructor || globals.XRWebGLBinding) && isCompositionGL(gl as Partial<AuraXRCompositionGL>))));
    },
    exit() {
      ++generation;
      entering = false;
      if (exiting) return exiting;
      const candidate = pending;
      const setup = borrowedSetup;
      pending = null;
      const active = controller;
      const oldSession = session;
      // Set the barrier before native end can dispatch an event. Repeated
      // exits share it and a new enter waits until the owned session is closed.
      const closing = Promise.resolve().then(async () => {
        if (setup) await setup;
        if (candidate) await candidate.end();
        if (active) {
          if (restoreState) { await layers?.dispose(); await restoreState(); }
          try { await active.end(); } finally { teardown(oldSession ?? undefined); }
        }
      });
      exiting = closing;
      return closing.finally(() => { if (exiting === closing) exiting = null; });
    },
    on(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener as Listener<AuraXREventName>);
      listeners.set(event, set);
      return () => { set.delete(listener as Listener<AuraXREventName>); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      void runtime.exit().finally(() => listeners.clear());
    },
    inputSourceId(inputSource) {
      return inputSource && typeof inputSource === "object" ? controller?.inputSourceId(inputSource) : undefined;
    }
  };
  return runtime;
}

function depthOptions(depth: { readonly near?: number; readonly far?: number } | undefined): { readonly depthNear?: number; readonly depthFar?: number } {
  return { ...(depth?.near !== undefined ? { depthNear: depth.near } : {}), ...(depth?.far !== undefined ? { depthFar: depth.far } : {}) };
}
function isCompositionGL(gl: Partial<AuraXRCompositionGL>): gl is AuraXRCompositionGL {
  return typeof gl.createFramebuffer === "function" && typeof gl.deleteFramebuffer === "function" && typeof gl.bindFramebuffer === "function" &&
    typeof gl.framebufferTexture2D === "function" && typeof gl.FRAMEBUFFER === "number" && typeof gl.COLOR_ATTACHMENT0 === "number" &&
    typeof gl.DEPTH_ATTACHMENT === "number" && typeof gl.DEPTH_COMPONENT24 === "number" && typeof gl.TEXTURE_2D === "number";
}
function attachEvents(
  session: A3DXRSessionLike,
  referenceSpace: NonNullable<WebXRSessionController["xrReferenceSpace"]>,
  onEnd: () => void,
  onReset: (event: A3DXREventLike) => void,
  emit: <K extends AuraXREventName>(event: K, payload: AuraXREventMap[K]) => void
): () => void {
  const removers: (() => void)[] = [];
  const listen = (target: A3DXRSessionLike | typeof referenceSpace, name: string, callback: (event: A3DXREventLike) => void): void => {
    target.addEventListener?.(name, callback);
    removers.push(() => target.removeEventListener?.(name, callback));
  };
  listen(session, "end", onEnd);
  listen(session, "inputsourceschange", (event) => emit("inputsourceschange", { added: Array.from(event?.added ?? []), removed: Array.from(event?.removed ?? []) }));
  listen(session, "visibilitychange", () => emit("visibilitychange", { visibilityState: session.visibilityState ?? "unknown" }));
  for (const name of ["select", "selectstart", "selectend", "squeeze", "squeezestart", "squeezeend"] as const) {
    listen(session, name, (event) => emit(name, { inputSource: event?.inputSource }));
  }
  listen(referenceSpace, "reset", onReset);
  return () => { for (const remove of removers) remove(); };
}
