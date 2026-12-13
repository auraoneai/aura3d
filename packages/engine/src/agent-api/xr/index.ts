import { createXRButton } from "./xrButton.js";
import { createAuraXRRuntime } from "./xrRuntime.js";
import { attachXRSceneHelpers, createXRSceneHelpers } from "./XRSceneHelpers.js";
import { createXRInputRig, XR_HAND_JOINT_NAMES } from "./XRInputRig.js";
import { createXRPlanes } from "./XRPlanes.js";

/**
 * threejs-parity SC-04: WebXR entry points. `xr.button()` is three's
 * `VRButton`/`ARButton`; `app.xr` is the session runtime. The unit suite uses fake
 * XR objects; `tests/browser/parity-xr.spec.ts` additionally runs it against the
 * independent iwer WebXR emulator. A real headset or native browser is untested.
 */
export const xr = Object.freeze({
  button: createXRButton,
  createRuntime: createAuraXRRuntime,
  createSceneHelpers: createXRSceneHelpers,
  attachSceneHelpers: attachXRSceneHelpers,
  planes: createXRPlanes,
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
  handJointNames: XR_HAND_JOINT_NAMES
});

export { createAuraXRRuntime } from "./xrRuntime.js";
export type { AuraXRLayerConstructor, AuraXRLayerInit, AuraXRRuntimeOptions, AuraXRWebGLBindingConstructor } from "./xrRuntime.js";
export { attachXRSceneHelpers, createXRSceneHelpers } from "./XRSceneHelpers.js";
export type { AuraXRSceneHelperOptions, AuraXRSceneHelpers, AuraXRVisual } from "./XRSceneHelpers.js";
export { createXRInputRig, XR_HAND_JOINT_NAMES } from "./XRInputRig.js";
export type {
  AuraXRControllerModelOptions,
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
  AuraXRRuntime,
  AuraXRSessionInit,
  AuraXRSessionProvenance,
  AuraXRViewCamera
} from "./types.js";
