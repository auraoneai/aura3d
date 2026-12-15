import { createXRButton } from "./xrButton.js";
import { createAuraXRRuntime } from "./xrRuntime.js";
import { attachXRSceneHelpers, createXRSceneHelpers } from "./XRSceneHelpers.js";
import { createXRInputRig, XR_HAND_JOINT_NAMES } from "./XRInputRig.js";
import { attachXREstimatedLight, createXREstimatedLight } from "./XREstimatedLight.js";
import { attachXRPlaneMeshes } from "./XRPlaneMeshes.js";
import { createXRDepthOcclusion, readXRDepthMeters } from "./xrDepth.js";

/**
 * threejs-parity SC-04 / WP16: WebXR entry points. `xr.button()` is three's
 * `VRButton`/`ARButton`/`XRButton`; `app.xr` is the session runtime. The unit
 * suite uses simulated XR objects; browser specs (`xr-stereo-presentation.spec.ts`,
 * `xr-gl-multiview.spec.ts`, `xr-depth-occlusion.spec.ts`, `parity-xr-input-rig.spec.ts`)
 * exercise real WebGL2 rendering with injected sessions. A physical headset has
 * not been verified.
 */
export const xr = Object.freeze({
  button: createXRButton,
  layers: (runtime: import("./types.js").AuraXRRuntime) => runtime.layers ?? null,
  planes: attachXRPlaneMeshes,
  estimatedLight: attachXREstimatedLight,
  createRuntime: createAuraXRRuntime,
  createSceneHelpers: createXRSceneHelpers,
  attachSceneHelpers: attachXRSceneHelpers,
  /**
   * Draw detected AR planes as mutable meshes, updated before the scene renders.
   *
   * @example
   * import { createAuraApp, scene, xr } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * xr.attachPlaneMeshes(app.xr!, { nodes: app.nodes });
   * await app.xr!.enter("immersive-ar", { planeDetection: true });
   */
  attachPlaneMeshes: attachXRPlaneMeshes,
  /**
   * Query calibrated CPU depth at normalized WebXR view coordinates (top-left origin).
   * Returns null for invalid or missing samples, including GPU-only depth.
   *
   * @example
   * import { createAuraApp, scene, xr } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * app.xr?.on("pose", (event) => {
   *   if (!event) return;
   *   for (const eye of event.sample.depth) console.log(eye.eye, xr.readDepthMeters(eye, 0.5, 0.5));
   * });
   */
  readDepthMeters: readXRDepthMeters,
  /** WebGL2 depth-only prepass. The app runtime installs it for negotiated depth. */
  depthOcclusion: createXRDepthOcclusion,
  /**
   * Scene nodes that follow the XR controllers and hands: a grip node and a
   * target-ray node per controller and 25 joint nodes per hand, with optional
   * generic controller models, pointer rays and sphere hands. See
   * `createXRInputRig`. Tested with a simulated session and drawn on software
   * WebGL2 from frame samples; not verified on a headset.
   *
   * @example
   * import { createAuraApp, primitives, scene, xr } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const rig = xr.inputRig({ nodes: app.nodes, runtime: app.xr, controllerModels: true, pointers: true });
   * app.nodes.add?.(primitives.sphere({ name: "ball", scale: 0.1 }).runtime({ id: "ball" }), { parent: rig.slot(0).grip.id });
   * rig.slot(0).on("squeezestart", () => console.log("grabbed"));
   */
  inputRig: createXRInputRig,
  /**
   * The 25 hand joint names of the WebXR Hand Input specification, in specification order.
   *
   * @example
   * import { xr } from "@aura3d/engine";
   *
   * const fingertips = xr.handJointNames.filter((name) => name.endsWith("-tip")); // five names
   */
  handJointNames: XR_HAND_JOINT_NAMES,
  /**
   * three's `XREstimatedLight`: applies the AR light estimate to a directional
   * and an ambient light target and restores the authored values when the
   * estimate is lost. See `createXREstimatedLight`.
   *
   * @example
   * import { xr } from "@aura3d/engine";
   *
   * declare const sun: { setLight?(patch: { intensity?: number; color?: string }): void };
   * const light = xr.createEstimatedLight({ directional: sun, authored: { directional: { intensity: 1 } } });
   * light.update({ direction: [0, 1, 0], intensity: [2, 2, 2], sphericalHarmonics: [] });
   */
  createEstimatedLight: createXREstimatedLight,
  /**
   * Drives `xr.createEstimatedLight` from `app.xr`: estimates on each pose and
   * restores on reset, hidden visibility and session end.
   *
   * @example
   * import { createAuraApp, scene, xr } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const light = xr.attachEstimatedLight(app.xr, { authored: { directional: { intensity: 1 } } });
   * light.dispose();
   */
  attachEstimatedLight: attachXREstimatedLight
});

export { createAuraXRRuntime } from "./xrRuntime.js";
export type { AuraXRLayerConstructor, AuraXRLayerInit, AuraXRRuntimeOptions, AuraXRWebGLBindingConstructor } from "./xrRuntime.js";
export { attachXRSceneHelpers, createXRSceneHelpers } from "./XRSceneHelpers.js";
export type { AuraXRSceneHelperOptions, AuraXRSceneHelpers, AuraXRVisual } from "./XRSceneHelpers.js";
export type { AuraXRPlaneMeshOptions } from "./XRPlaneMeshes.js";
export type { AuraXRHandSkin } from "./XRHandSkin.js";
export { createXRInputRig, XR_HAND_JOINT_NAMES } from "./XRInputRig.js";
export { attachXREstimatedLight, createXREstimatedLight, resolveXRLightEstimate } from "./XREstimatedLight.js";
export type { AuraXREstimatedLight, AuraXREstimatedLightOptions, AuraXRLightEstimate, AuraXRLightTarget } from "./XREstimatedLight.js";
export type {
  AuraXRControllerModelOptions,
  AuraXRControllerProfile,
  AuraXRControllerResponse,
  AuraXRHandJointName,
  AuraXRHandModelOptions,
  AuraXRInputEvent,
  AuraXRInputRig,
  AuraXRInputRigOptions,
  AuraXRInputSlot,
  AuraXRInputSlotEventMap,
  AuraXRNodeRegistryLike,
  AuraXRPointerOptions
} from "./XRInputRig.js";
export { createXRButton } from "./xrButton.js";
export type {
  AuraXRButtonDocumentLike,
  AuraXRButtonElementLike,
  AuraXRButtonHandle,
  AuraXRButtonLabels,
  AuraXRButtonOptions,
  AuraXRButtonState
} from "./xrButton.js";
export { applyXRViewOverride, getXRViewCamera, setXRViewCamera } from "./xrViewOverride.js";
export type {
  AuraXRDeviceBridge,
  AuraXREnterResult,
  AuraXREventMap,
  AuraXREventName,
  AuraXRFrameEvent,
  AuraXRMode,
  AuraXRPoseEvent,
  AuraXRRuntime,
  AuraXRSessionInit,
  AuraXRSessionProvenance,
  AuraXRViewCamera
} from "./types.js";
export type { AuraXRLayerDescriptor, AuraXRLayers } from "./XRCompositionLayers.js";
