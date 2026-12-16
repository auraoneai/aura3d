import type {
  A3DXRHandedness, A3DXRInputSourceLike, WebXRControllerSample, WebXRFrameSample, WebXRHandSample
} from "@aura3d/input";
import type { AnimationPose } from "@aura3d/animation";
import { Quaternion, Vector3 } from "@aura3d/math";
import { nearestHandHit, type XRHandHit, type XRHandTarget } from "./XRHandPointer.js";
import type { AuraQuat } from "../../contracts/sceneGraph.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { model } from "../nodes/model.js";
import { primitives } from "../nodes/primitives.js";
import type { AuraAssetRef, AuraColor, AuraRuntimeNodeHandle, AuraSceneNode, AuraVec3 } from "../nodes/types.js";
import type { AuraXRRuntime } from "./types.js";
import { resolveXRHandSkinPose, type AuraXRHandSkin } from "./XRHandSkin.js";

/**
 * The 25 hand joints of the WebXR Hand Input specification, in specification order.
 * Also available as `xr.handJointNames`.
 *
 * @example
 * import { xr } from "@aura3d/engine";
 *
 * console.log(xr.handJointNames.length, xr.handJointNames[0]); // 25 "wrist"
 */
export const XR_HAND_JOINT_NAMES = [
  "wrist",
  "thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip",
  "index-finger-metacarpal", "index-finger-phalanx-proximal", "index-finger-phalanx-intermediate", "index-finger-phalanx-distal", "index-finger-tip",
  "middle-finger-metacarpal", "middle-finger-phalanx-proximal", "middle-finger-phalanx-intermediate", "middle-finger-phalanx-distal", "middle-finger-tip",
  "ring-finger-metacarpal", "ring-finger-phalanx-proximal", "ring-finger-phalanx-intermediate", "ring-finger-phalanx-distal", "ring-finger-tip",
  "pinky-finger-metacarpal", "pinky-finger-phalanx-proximal", "pinky-finger-phalanx-intermediate", "pinky-finger-phalanx-distal", "pinky-finger-tip"
] as const;

/**
 * One of the 25 WebXR hand joint names, for example `"index-finger-tip"`.
 *
 * @example
 * import type { AuraXRHandJointName } from "@aura3d/engine";
 *
 * const fingertips: AuraXRHandJointName[] = ["thumb-tip", "index-finger-tip", "middle-finger-tip", "ring-finger-tip", "pinky-finger-tip"];
 */
export type AuraXRHandJointName = typeof XR_HAND_JOINT_NAMES[number];

/**
 * The part of a node registry the rig needs: `add` and `get` are required at
 * run time, `remove` is used by `dispose()`. `app.nodes` satisfies it.
 *
 * @example
 * import { createAuraApp, scene, type AuraXRNodeRegistryLike } from "@aura3d/engine";
 *
 * const registry: AuraXRNodeRegistryLike = createAuraApp(document.querySelector("canvas")!, { scene: scene() }).nodes;
 */
export interface AuraXRNodeRegistryLike {
  add?(node: AuraSceneNode | AuraNodeBuilder<AuraSceneNode>, options?: { readonly parent?: string }): AuraRuntimeNodeHandle;
  remove?(idOrHandle: string | AuraRuntimeNodeHandle): boolean;
  get?(id: string): AuraRuntimeNodeHandle | undefined;
}

/**
 * What an input slot reports when its source connects, disconnects, or presses.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * xr.inputRig({ nodes: app.nodes, runtime: app.xr }).slot(0).on("selectstart", (event) => {
 *   console.log(event.index, event.handedness, event.controller?.primaryValue);
 * });
 */
export interface AuraXRInputEvent {
  /** Slot index: the position of the input source in the session's list. */
  readonly index: number;
  readonly handedness: A3DXRHandedness;
  /** The latest sampled controller of this slot; undefined when the event arrives before any frame sampled it. */
  readonly controller?: WebXRControllerSample;
  /** The browser's XRInputSource, when the event came from the session. */
  readonly inputSource?: A3DXRInputSourceLike;
}

/**
 * Events of one input slot. `select` and `squeeze` events are the session's
 * own; `pinchstart` and `pinchend` are derived from the hand joints.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const slot = xr.inputRig({ nodes: app.nodes, runtime: app.xr }).slot(0);
 * slot.on("connected", ({ handedness }) => console.log("connected", handedness));
 * slot.on("squeezestart", () => console.log("grab"));
 * slot.on("pinchend", () => console.log("release"));
 */
export interface AuraXRInputSlotEventMap {
  readonly connected: AuraXRInputEvent;
  readonly disconnected: AuraXRInputEvent;
  readonly select: AuraXRInputEvent;
  readonly selectstart: AuraXRInputEvent;
  readonly selectend: AuraXRInputEvent;
  readonly squeeze: AuraXRInputEvent;
  readonly squeezestart: AuraXRInputEvent;
  readonly squeezeend: AuraXRInputEvent;
  /** Thumb tip and index finger tip came within the pinch distance. */
  readonly pinchstart: AuraXRInputEvent;
  /** Thumb tip and index finger tip moved apart again. */
  readonly pinchend: AuraXRInputEvent;
}

interface ControllerAsset {
  readonly asset: AuraAssetRef<"model">;
  /** Named components address GLB bones. An omitted name drives the entire model. */
  readonly responses?: readonly AuraXRControllerResponse[];
}

/**
 * Choices for the default controller model.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * xr.inputRig({ nodes: app.nodes, runtime: app.xr, controllerModels: { color: "#3b82f6" } });
 */
export interface AuraXRControllerModelOptions {
  readonly profiles?: Readonly<Record<string, Partial<Record<A3DXRHandedness, ControllerAsset>>>>;
  /** Optional asynchronous preparation shared by all slots using the same asset. */
  readonly prepare?: (asset: AuraAssetRef<"model">, signal: AbortSignal) => Promise<void>;
  readonly onError?: (asset: AuraAssetRef<"model">, error: unknown) => void;
  readonly color?: AuraColor;
}

export interface AuraXRControllerProfile {
  /** Build a scene subtree from admitted assets. Give its response nodes runtime ids derived from id. */
  readonly build: (id: string, handedness: A3DXRHandedness) => AuraSceneNode | AuraNodeBuilder<AuraSceneNode>;
  readonly responses?: readonly AuraXRControllerResponse[];
}

export interface AuraXRControllerResponse {
  /** GLB bone name or builder node id suffix. Omit to target the model root. */
  readonly node?: string;
  readonly input: "axis" | "button" | "pressed" | "touched";
  readonly index: number;
  readonly position?: readonly [AuraVec3, AuraVec3];
  readonly rotation?: readonly [AuraVec3, AuraVec3];
  /** Remap the normalized input before interpolating response endpoints. */
  readonly curve?: (value: number) => number;
  readonly visibleWhenActive?: boolean;
}

/**
 * Choices for the default pointer ray.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * xr.inputRig({ nodes: app.nodes, runtime: app.xr, pointers: { length: 2, color: "#22d3ee" } });
 */
export interface AuraXRPointerOptions {
  readonly mode?: "ray" | "hand";
  /** Hand mode samples targets from the midpoint of the thumb and index tips. */
  readonly targets?: readonly XRHandTarget[] | (() => readonly XRHandTarget[]);
  /** Length in metres. Defaults to 5. */
  readonly length?: number;
  readonly color?: AuraColor;
}

/**
 * Choices for the default hand model.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * xr.inputRig({ nodes: app.nodes, runtime: app.xr, handModels: { color: "#f5d0b5", fallbackJointRadius: 0.01 } });
 */
export interface AuraXRHandModelOptions {
  readonly primitive?: "sphere" | "box";
  readonly skins?: Readonly<Partial<Record<"left" | "right", AuraXRHandSkin>>>;
  readonly color?: AuraColor;
  /** Radius used for a joint whose radius the device does not report. Defaults to 0.008 metres. */
  readonly fallbackJointRadius?: number;
}

/**
 * Options of `createXRInputRig` (`xr.inputRig`).
 *
 * @example
 * import { createAuraApp, scene, xr, type AuraXRInputRigOptions } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const options: AuraXRInputRigOptions = { nodes: app.nodes, runtime: app.xr, slots: 2, pointers: true, pinchDistance: 0.02 };
 * xr.inputRig(options);
 */
export interface AuraXRInputRigOptions {
  /** Where the nodes are created. Pass `app.nodes`. */
  readonly nodes: AuraXRNodeRegistryLike;
  /** Subscribe to this runtime's frames and input events. Pass `app.xr`. Without it, call `update(sample)` yourself. */
  readonly runtime?: AuraXRRuntime;
  /** Prefix of every node id the rig creates. Defaults to `"xr-input"`; use distinct prefixes for two rigs on one registry. */
  readonly idPrefix?: string;
  /** Number of input slots created up front. Defaults to 2; more are added when the session reports more sources. */
  readonly slots?: number;
  /**
   * Select a handed model by profile, falling back to a procedural controller
   * while loading or when the device is unknown. Defaults to false.
   */
  readonly controllerModels?: boolean | AuraXRControllerModelOptions;
  /** Authored models keyed by WebXR profile id, matched in the browser's preference order. */
  readonly controllerProfiles?: Readonly<Record<string, AuraXRControllerProfile>>;
  /** Draw a target ray or a hand cursor. Defaults to false. */
  readonly pointers?: boolean | AuraXRPointerOptions;
  /** Draw a skinned hand or joint primitives sized from tracked radii. Defaults to false. */
  readonly handModels?: boolean | AuraXRHandModelOptions;
  /** Optional skinned GLBs driven by local joint transforms. Joint primitives remain a fallback when enabled. */
  readonly handSkins?: Readonly<Partial<Record<"left" | "right", AuraXRHandSkin>>>;
  /** Distance in metres between thumb tip and index finger tip below which a pinch starts. Defaults to 0.015. */
  readonly pinchDistance?: number;
}

/**
 * One tracked input: a controller, a hand, or both. Its nodes are ordinary
 * runtime node handles, so anything can be parented to them.
 *
 * Read `grip`, `targetRay`, `hand` and `joint(name)` from the slot each time
 * you use them and do not store the handle. In an app whose scene has nothing
 * else to draw, `app.nodes.add` replaces the scene and issues new handles; a
 * stored one would then be ignored without an error. To parent an object, use
 * the node's id (`{ parent: slot.grip.id }`): ids never change.
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const slot = xr.inputRig({ nodes: app.nodes, runtime: app.xr }).slot(0);
 * app.onFrame(() => {
 *   if (slot.targetRayTracked) console.log("pointing from", slot.targetRay.getWorldPosition());
 *   if (slot.handTracked) console.log("index tip at", slot.joint("index-finger-tip").getWorldPosition());
 * });
 */
export interface AuraXRInputSlot {
  readonly index: number;
  /** True while an input source occupies this slot. */
  readonly connected: boolean;
  readonly handedness: A3DXRHandedness;
  /** The latest sampled controller of this slot. */
  readonly controller: WebXRControllerSample | undefined;
  /** Follows the grip pose: where the user holds the controller. Parent held objects here. Hidden while untracked. */
  readonly grip: AuraRuntimeNodeHandle;
  /** Follows the target-ray pose: origin at the pointing origin, pointing along local -Z. Hidden while untracked. */
  readonly targetRay: AuraRuntimeNodeHandle;
  /** Parent of the 25 joint nodes of this slot's hand. Hidden while no hand is tracked. */
  readonly hand: AuraRuntimeNodeHandle;
  /** True while the grip node shows a pose from the current frame. */
  readonly gripTracked: boolean;
  /** True while the target-ray node shows a pose from the current frame. */
  readonly targetRayTracked: boolean;
  /** True while the hand of this slot is tracked. */
  readonly handTracked: boolean;
  /** True between `pinchstart` and `pinchend`. */
  readonly pinching: boolean;
  readonly pointerHit: XRHandHit | undefined;
  /** Hide the cursor and suppress target queries while holding an object. */
  setPointerAttached(attached: boolean): void;
  /** Number of successful actuator pulses on this slot, zero when disconnected. */
  pulse(intensity?: number, duration?: number): Promise<number>;
  /** The node that follows one hand joint. Its local scale is 1; `jointRadius` gives the joint's size. */
  joint(name: AuraXRHandJointName): AuraRuntimeNodeHandle;
  /** The radius in metres the device reported for a joint, or 0 when unknown. */
  jointRadius(name: AuraXRHandJointName): number;
  /** Listen to this slot. Returns a function that removes the listener. */
  on<K extends keyof AuraXRInputSlotEventMap>(event: K, listener: (payload: AuraXRInputSlotEventMap[K]) => void): () => void;
}

/**
 * Returned by `createXRInputRig` (`xr.inputRig`).
 *
 * @example
 * import { createAuraApp, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const rig = xr.inputRig({ nodes: app.nodes, runtime: app.xr });
 * const right = rig.byHandedness("right"); // undefined until a right-hand source connects
 * console.log(rig.slots.length, right?.connected);
 * rig.dispose(); // removes the rig's nodes
 */
export interface AuraXRInputRig {
  /** Every slot, connected or not. */
  readonly slots: readonly AuraXRInputSlot[];
  /** The slot at `index`, created on demand. */
  slot(index: number): AuraXRInputSlot;
  /** The connected slot of the left or right hand, if any. */
  byHandedness(handedness: "left" | "right"): AuraXRInputSlot | undefined;
  /** Move the nodes to the poses of a frame sample. Called for you when `runtime` was given. */
  update(sample: WebXRFrameSample): void;
  /** Disconnect every slot and hide its nodes; the nodes stay in the scene, hidden, for the next session. */
  clear(): void;
  /**
   * Remove the rig's nodes from the registry and stop listening. Nodes the app
   * parented under a grip, target-ray or joint node are removed with them;
   * re-parent anything you want to keep first.
   */
  dispose(): void;
}

type SlotListener = (payload: AuraXRInputEvent) => void;

interface SlotState {
  readonly index: number;
  /** Id of the slot's root node and prefix of every node under it, for example `xr-input/0`. */
  readonly base: string;
  readonly jointRadii: Map<AuraXRHandJointName, number>;
  profile?: AuraXRControllerProfile | ControllerAsset;
  profileHand?: A3DXRHandedness;
  skin?: AuraXRHandSkin;
  pointerHit?: XRHandHit;
  attached?: boolean;
  readonly listeners: Map<string, Set<SlotListener>>;
  sourceId: number | undefined;
  handedness: A3DXRHandedness;
  controller: WebXRControllerSample | undefined;
  gripTracked: boolean;
  targetRayTracked: boolean;
  handTracked: boolean;
  pinching: boolean;
  readonly api: AuraXRInputSlot;
}

const SESSION_EVENTS = ["select", "selectstart", "selectend", "squeeze", "squeezestart", "squeezeend"] as const;
const CONTROLLER_PARTS = ["handle", "head", "trigger"] as const;

/** A node spec that starts hidden. The builders have no visibility setter; the registry reads the field. */
function hiddenNode(builder: AuraNodeBuilder<AuraSceneNode>): AuraSceneNode {
  return { ...builder.toJSON(), visible: false } as AuraSceneNode;
}

/**
 * Create scene nodes that follow the XR input sources: for each controller a
 * grip node and a target-ray node, and for each tracked hand 25 joint nodes.
 * This is what three.js exposes as `renderer.xr.getControllerGrip(i)`,
 * `getController(i)` and `getHand(i)`.
 *
 * Each slot's nodes are added once, as one subtree under a root node with the
 * id `<idPrefix>/<slot index>`, and are added again if the app replaces its
 * scene with `app.setScene`. A slot's nodes are hidden while its source is
 * absent or untracked, so a model parented to a grip disappears when the
 * controller is put down and reappears when it is picked up.
 * Positions are in metres in the session's reference space, which the scene
 * treats as world space.
 *
 * Tested with a simulated session that feeds poses, and drawn on software
 * WebGL2 from frame samples passed to `update`. Not verified on a headset and
 * not rendered inside an XR session.
 *
 * @example
 * import { createAuraApp, primitives, scene, xr } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const rig = xr.inputRig({ nodes: app.nodes, runtime: app.xr, controllerModels: true, pointers: true, handModels: true });
 *
 * // Hold a sword in the right hand: parent it to that slot's grip node.
 * app.nodes.add?.(primitives.box({ name: "sword", scale: [0.03, 0.03, 0.8] }).runtime({ id: "sword" }), { parent: rig.slot(1).grip.id });
 *
 * rig.slot(1).on("selectstart", ({ controller }) => console.log("trigger pressed", controller?.handedness));
 * rig.slot(0).on("pinchstart", () => console.log("left hand pinched"));
 * await app.xr?.enter("immersive-vr", { optionalFeatures: ["hand-tracking"] });
 */
export function createXRInputRig(options: AuraXRInputRigOptions): AuraXRInputRig {
  const registry = options.nodes;
  if (!registry || typeof registry.add !== "function" || typeof registry.get !== "function") {
    throw new TypeError("createXRInputRig needs a node registry that can add and look up nodes; pass app.nodes.");
  }
  const add = registry.add.bind(registry);
  const get = registry.get.bind(registry);

  const prefix = options.idPrefix ?? "xr-input";
  const pinchDistance = options.pinchDistance ?? 0.015;
  if (!Number.isFinite(pinchDistance) || pinchDistance <= 0) throw new RangeError("XR pinch distance must be a positive number of metres.");
  const initialSlots = options.slots ?? 2;
  if (!Number.isInteger(initialSlots) || initialSlots < 0) throw new RangeError("XR input rig slot count must be a non-negative integer.");
  const controllerModel = options.controllerModels === true ? {} : options.controllerModels || undefined;
  const pointer = options.pointers === true ? {} : options.pointers || undefined;
  const handModel = options.handModels === true ? {} : options.handModels || undefined;
  const skins = handModel?.skins ?? options.handSkins;
  if ((options.controllerProfiles || controllerModel?.profiles || skins) && !registry.remove) throw new TypeError("XR models need a removable node registry");
  const fallbackRadius = handModel?.fallbackJointRadius ?? 0.008;
  const pointerLength = pointer?.length ?? 5;
  if (pointer && (!Number.isFinite(pointerLength) || pointerLength <= 0)) throw new RangeError("XR pointer length must be a positive number of metres.");

  const slots: SlotState[] = [];
  let disposed = false;

  /**
   * The node tree of one slot, every tracked node hidden.
   *
   * It is added with ONE `add` call, every node carries a runtime id, and the
   * rig never keeps a node handle. The reason is a property of the node
   * registry in an app whose scene has nothing to draw (the usual state of an
   * XR app before its content loads): there, every `add` and `remove` replaces
   * the app's scene, and the registry then creates NEW handles for all nodes.
   * A handle kept from before still accepts `setPosition` and `setVisible`
   * without error, but it no longer affects what is drawn. Transforms and
   * visibility set through the current handle do survive the replacement.
   * So the rig looks every node up by id each time it touches it: see `live`.
   */
  const slotTree = (index: number): AuraNodeBuilder<AuraSceneNode> => {
    const base = `${prefix}/${index}`;
    const gripChildren: AuraSceneNode[] = [];
    if (controllerModel) {
      const material = { color: controllerModel.color ?? "#2c2f36", roughness: 0.6 };
      // A generic controller in grip space: the handle lies along the grip axis, the head and trigger sit in front (-Z).
      gripChildren.push(
        hiddenNode(primitives.cylinder({ name: `xr controller handle ${index}`, scale: [0.034, 0.1, 0.034], rotation: [Math.PI / 2, 0, 0], position: [0, 0, 0.03], castShadow: false, material })
          .runtime({ id: `${base}/grip/model/handle` })),
        hiddenNode(primitives.sphere({ name: `xr controller head ${index}`, scale: [0.05, 0.036, 0.05], position: [0, 0.01, -0.035], castShadow: false, material })
          .runtime({ id: `${base}/grip/model/head` })),
        hiddenNode(primitives.box({ name: `xr controller trigger ${index}`, scale: [0.012, 0.022, 0.02], position: [0, -0.016, -0.045], castShadow: false, material })
          .runtime({ id: `${base}/grip/model/trigger` }))
      );
    }
    const rayChildren: AuraSceneNode[] = [];
    if (pointer && pointer.mode !== "hand") {
      // A unit box spans -0.5 to 0.5: scaled to the length and moved half its length forward, it runs from the origin along -Z.
      rayChildren.push(hiddenNode(primitives.box({
        name: `xr pointer ${index}`, scale: [0.002, 0.002, pointerLength], position: [0, 0, -pointerLength / 2], castShadow: false, receiveShadow: false,
        material: { color: pointer.color ?? "#ffffff", emissive: pointer.color ?? "#ffffff", emissiveIntensity: 1 }
      }).runtime({ id: `${base}/target-ray/pointer` })));
    }
    const jointNodes = XR_HAND_JOINT_NAMES.map((name) => hiddenNode(group(`xr ${name} ${index}`, handModel ? [
      hiddenNode(primitives[handModel.primitive ?? "sphere"]({
        name: `xr ${name} model ${index}`, scale: fallbackRadius * 2, castShadow: false,
        material: { color: handModel.color ?? "#e8c4a8", roughness: 0.7 }
      }).runtime({ id: `${base}/hand/${name}/model` }))
    ] : []).runtime({ id: `${base}/hand/${name}` })));
    if (pointer?.mode === "hand") {
      const pointerColor = pointer.color ?? "#ffffff";
      jointNodes.push(
        hiddenNode(primitives.sphere({
          name: `xr hand cursor ${index}`, scale: 0.012, castShadow: false, receiveShadow: false,
          material: { color: pointerColor, emissive: pointerColor, emissiveIntensity: 1 }
        }).runtime({ id: `${base}/hand/cursor` })),
        hiddenNode(primitives.box({
          name: `xr hand pointer ray ${index}`, scale: [0.002, 0.002, pointerLength], castShadow: false, receiveShadow: false,
          material: { color: pointerColor, emissive: pointerColor, emissiveIntensity: 1 }
        }).runtime({ id: `${base}/hand/pointer-ray` })),
      );
    }
    // The slot root stays visible at the origin; it only groups the three tracked nodes.
    return group(`xr input ${index}`, [
      hiddenNode(group(`xr grip ${index}`, gripChildren).runtime({ id: `${base}/grip` })),
      hiddenNode(group(`xr target ray ${index}`, rayChildren).runtime({ id: `${base}/target-ray` })),
      hiddenNode(group(`xr hand ${index}`, jointNodes).runtime({ id: `${base}/hand` }))
    ]).runtime({ id: base });
  };

  /**
   * The registry's current handle for one of the slot's nodes. Looked up on
   * every use and never cached: see `slotTree`. If the node is gone because
   * the app replaced its scene (`app.setScene` drops every node that was
   * added at runtime), the slot's tree is added again, hidden; the next frame
   * sample restores its poses.
   */
  const live = (slot: SlotState, suffix: string): AuraRuntimeNodeHandle => {
    const id = suffix ? `${slot.base}/${suffix}` : slot.base;
    let handle = get(id);
    if (!handle && !disposed) {
      add(slotTree(slot.index));
      slot.gripTracked = false;
      slot.targetRayTracked = false;
      slot.handTracked = false;
      handle = get(id);
    }
    if (!handle) throw new Error(`XR input rig node "${id}" is not in the node registry.`);
    return handle;
  };

  const createSlot = (index: number): SlotState => {
    const base = `${prefix}/${index}`;
    add(slotTree(index));
    const state: SlotState = {
      index, base, jointRadii: new Map(), listeners: new Map(),
      sourceId: undefined, handedness: "none", controller: undefined,
      gripTracked: false, targetRayTracked: false, handTracked: false, pinching: false,
      api: undefined as unknown as AuraXRInputSlot
    };
    (state as { api: AuraXRInputSlot }).api = {
      index,
      get connected() { return state.sourceId !== undefined; },
      get handedness() { return state.handedness; },
      get controller() { return state.controller; },
      get grip() { return live(state, "grip"); },
      get targetRay() { return live(state, "target-ray"); },
      get hand() { return live(state, "hand"); },
      get gripTracked() { return state.gripTracked; },
      get targetRayTracked() { return state.targetRayTracked; },
      get handTracked() { return state.handTracked; },
      get pinching() { return state.pinching; },
      get pointerHit() { return state.pointerHit; },
      setPointerAttached(attached) {
        if (disposed) return;
        state.attached = attached;
        if (attached) hideCursor(state);
      },
      pulse(intensity, duration) {
        return state.sourceId === undefined || disposed ? Promise.resolve(0)
          : options.runtime?.pulse?.(state.sourceId, intensity, duration) ?? Promise.resolve(0);
      },
      joint(name) {
        if (!XR_HAND_JOINT_NAMES.includes(name)) throw new RangeError(`Unknown XR hand joint "${String(name)}".`);
        return live(state, `hand/${name}`);
      },
      jointRadius(name) { return state.jointRadii.get(name) ?? 0; },
      on(event, listener) {
        const set = state.listeners.get(event) ?? new Set<SlotListener>();
        set.add(listener as SlotListener);
        state.listeners.set(event, set);
        return () => { set.delete(listener as SlotListener); };
      }
    };
    return state;
  };

  const ensureSlot = (index: number): SlotState => {
    if (!Number.isInteger(index) || index < 0) throw new RangeError("XR input slot index must be a non-negative integer.");
    if (disposed) throw new Error("The XR input rig was disposed.");
    while (slots.length <= index) slots.push(createSlot(slots.length));
    return slots[index]!;
  };

  const emit = (slot: SlotState, event: string, inputSource?: A3DXRInputSourceLike): void => {
    const payload: AuraXRInputEvent = {
      index: slot.index, handedness: slot.handedness,
      ...(slot.controller ? { controller: slot.controller } : {}),
      ...(inputSource ? { inputSource } : {})
    };
    for (const listener of [...(slot.listeners.get(event) ?? [])]) {
      try { listener(payload); } catch { /* one listener must not stop the others or the frame */ }
    }
  };

  const show = (slot: SlotState, suffix: string, visible: boolean): void => {
    const handle = live(slot, suffix);
    if (handle.visible !== visible) handle.setVisible(visible);
  };
  const showGrip = (slot: SlotState, visible: boolean): void => {
    show(slot, "grip", visible);
    const model = slot.profile && get(profileId(slot));
    if (controllerModel) for (const part of CONTROLLER_PARTS) show(slot, `grip/model/${part}`, visible && !model);
    if (model && model.visible !== visible) model.setVisible(visible);
  };

  const profileId = (slot: SlotState): string => `${slot.base}/grip/profile`;
  // Async completions only update cache state. Only the current frame may mount a model.
  const assetKey = (asset: AuraAssetRef<"model">) => JSON.stringify([asset.id, asset.url, asset.hash ?? asset.sha256]);
  const cache = new Map<string, { abort: AbortController; ready: boolean; failed: boolean; template: AuraSceneNode }>();
  const updateProfile = (slot: SlotState, controller: WebXRControllerSample): void => {
    const assets = controllerModel?.profiles;
    if (!assets && !options.controllerProfiles) return;
    const profile = controller.profiles.map((key) =>
      (assets && Object.hasOwn(assets, key) ? assets[key]?.[controller.handedness] : undefined) ??
      (options.controllerProfiles && Object.hasOwn(options.controllerProfiles, key) ? options.controllerProfiles[key] : undefined)
    ).find(Boolean);
    const id = profileId(slot);
    if (profile !== slot.profile || slot.profileHand !== controller.handedness) {
      if (slot.profile && get(id)) registry.remove!(id);
      slot.profile = profile;
      slot.profileHand = controller.handedness;
    }
    if (!profile) return;
    if (!get(id)) {
      let built: AuraSceneNode | AuraNodeBuilder<AuraSceneNode>;
      if ("asset" in profile) {
        const { asset } = profile;
        const key = assetKey(asset);
        let entry = cache.get(key);
        if (!entry) {
          const abort = new AbortController();
          const prepared = { abort, ready: !controllerModel?.prepare, failed: false, template: model(asset, { scaleMode: "world" }).toJSON() };
          cache.set(key, prepared);
          if (controllerModel?.prepare) {
            const prepare = controllerModel.prepare;
            void Promise.resolve().then(() => abort.signal.aborted || disposed ? undefined : prepare(asset, abort.signal))
              .then(() => { if (!abort.signal.aborted && !disposed) prepared.ready = true; }, error => {
                prepared.failed = true;
                if (!abort.signal.aborted && !disposed) controllerModel.onError?.(asset, error);
              });
          }
          entry = prepared;
        }
        if (!entry.ready) return;
        built = entry.template;
      } else built = profile.build(id, controller.handedness);
      add(("toJSON" in built ? built : new AuraNodeBuilder(built)).runtime({ id }), { parent: `${slot.base}/grip` });
    }
    const bones: AnimationPose["bones"] = Object.create(null);
    for (const response of profile.responses ?? []) {
      const button = controller.buttons?.[response.index];
      const input = response.input === "axis"
        ? (Math.min(1, Math.max(-1, controller.axes[response.index] ?? 0)) + 1) * 0.5
        : response.input === "button" ? Math.min(1, Math.max(0, button?.value ?? 0))
        : Number(Boolean(response.input === "pressed" ? button?.pressed : button?.touched));
      const weight = Math.max(0, Math.min(1, response.curve?.(input) ?? input));
      if (!Number.isFinite(weight)) continue;
      if ("asset" in profile && response.node) {
        const rotation = response.rotation && mixVector(response.rotation, weight);
        bones[response.node] = {
          ...bones[response.node],
          ...(response.position ? { position: new Vector3(...mixVector(response.position, weight)) } : {}),
          ...(rotation ? { rotation: Quaternion.fromEuler(...rotation, "ZYX") } : {}),
          ...(response.visibleWhenActive ? { scale: weight > (response.input === "axis" ? 0.5 : 0) ? new Vector3(1, 1, 1) : new Vector3(0, 0, 0) } : {})
        };
        continue;
      }
      const target = get(response.node ? `${id}/${response.node}` : id);
      if (!target) continue;
      if (response.position) target.setPosition(...mixVector(response.position, weight));
      if (response.rotation) target.setRotation(...mixVector(response.rotation, weight));
      if (response.visibleWhenActive && response.node) target.setVisible(weight > (response.input === "axis" ? 0.5 : 0));
    }
    if (Object.keys(bones).length) get(id)?.setAnimationPose({ bones });
  };
  const showTargetRay = (slot: SlotState, visible: boolean): void => {
    show(slot, "target-ray", visible);
    if (pointer && pointer.mode !== "hand") show(slot, "target-ray/pointer", visible);
  };
  const showJoint = (slot: SlotState, name: AuraXRHandJointName, visible: boolean, showModel = visible): void => {
    show(slot, `hand/${name}`, visible);
    if (handModel) show(slot, `hand/${name}/model`, showModel);
  };
  const skinId = (slot: SlotState): string => `${slot.base}/hand/skin`;
  const updateHandSkin = (slot: SlotState, hand: WebXRHandSample | undefined): boolean => {
    const skin = hand && hand.handedness !== "none" ? skins?.[hand.handedness] : undefined;
    const id = skinId(slot);
    if (hand && skin !== slot.skin) {
      const existing = get(id);
      if (existing) {
        existing.setVisible(false).setAnimationPose(undefined);
        registry.remove!(id);
      }
      slot.skin = skin;
    }
    let handle = get(id);
    const pose = skin && hand ? resolveXRHandSkinPose(skin, hand) : undefined;
    if (!pose || !skin) {
      if (handle?.visible) handle.setVisible(false).setAnimationPose(undefined);
      return false;
    }
    if (!handle) {
      add(model(skin.asset, { name: id, scaleMode: "world", visible: false }).runtime({ id }), { parent: `${slot.base}/hand` });
      handle = get(id);
    }
    if (!handle) return false;
    handle.setAnimationPose(pose);
    if (!handle.visible) handle.setVisible(true);
    return true;
  };

  /** Write a rigid pose given as a column-major 4x4 matrix onto a node. Returns false when there is no pose. */
  const applyMatrix = (slot: SlotState, suffix: string, matrix: readonly number[] | null): boolean => {
    if (!matrix) return false;
    const rotation = quaternionToEulerZYX(quaternionFromRotationMatrix(matrix));
    live(slot, suffix).setTransform({ position: [matrix[12]!, matrix[13]!, matrix[14]!], rotation });
    return true;
  };

  const hideCursor = (slot: SlotState): void => {
    slot.pointerHit = undefined;
    if (pointer?.mode === "hand") {
      show(slot, "hand/cursor", false);
      show(slot, "hand/pointer-ray", false);
    }
  };

  const hideSlot = (slot: SlotState): void => {
    slot.gripTracked = false;
    slot.targetRayTracked = false;
    slot.handTracked = false;
    hideCursor(slot);
    showGrip(slot, false);
    showTargetRay(slot, false);
    show(slot, "hand", false);
    const skin = get(skinId(slot));
    if (skin?.visible) skin.setVisible(false).setAnimationPose(undefined);
    for (const name of XR_HAND_JOINT_NAMES) showJoint(slot, name, false);
  };

  /** Drop every per-source pose cache: a stale pose must not draw, and a pinch must not span a tracking gap. */
  const invalidate = (slot: SlotState): void => {
    if (slot.pinching) { slot.pinching = false; emit(slot, "pinchend"); }
    slot.jointRadii.clear();
    hideSlot(slot);
  };

  const disconnect = (slot: SlotState): void => {
    if (slot.sourceId === undefined) return;
    if (slot.pinching) { slot.pinching = false; emit(slot, "pinchend"); }
    hideSlot(slot);
    if (slot.profile && get(profileId(slot))) registry.remove!(profileId(slot));
    if (skins && get(skinId(slot))) registry.remove!(skinId(slot));
    slot.profile = undefined;
    slot.skin = undefined;
    slot.attached = false;
    emit(slot, "disconnected");
    slot.sourceId = undefined;
    slot.controller = undefined;
    slot.handedness = "none";
    slot.jointRadii.clear();
  };

  const updateHand = (slot: SlotState, hand: WebXRHandSample | undefined): void => {
    const tracked = hand !== undefined && hand.tracked;
    slot.handTracked = tracked;
    show(slot, "hand", tracked);
    const skinVisible = skins ? updateHandSkin(slot, hand) : false;
    for (const name of XR_HAND_JOINT_NAMES) {
      const sample = tracked ? hand.joints[name] : undefined;
      if (!sample || !sample.position) {
        showJoint(slot, name, false);
        slot.jointRadii.delete(name);
        continue;
      }
      live(slot, `hand/${name}`).setTransform({
        position: sample.position,
        ...(sample.orientation ? { rotation: quaternionToEulerZYX(normalizedQuaternion(sample.orientation)) } : {})
      });
      slot.jointRadii.set(name, sample.radius);
      // Both primitives span one unit at scale 1.
      if (handModel) live(slot, `hand/${name}/model`).setScale((sample.radius > 0 ? sample.radius : fallbackRadius) * 2);
      showJoint(slot, name, true, !skinVisible);
    }
    const thumb = tracked ? hand.joints["thumb-tip"]?.position : undefined;
    const index = tracked ? hand.joints["index-finger-tip"]?.position : undefined;
    if (pointer?.mode === "hand" && hand && thumb && index && !slot.attached) {
      const origin = mixVector([thumb, index], 0.5);
      const ray = slot.controller?.targetRayMatrix;
      const orientation = normalizedQuaternion((ray ? quaternionFromRotationMatrix(ray) : hand.joints["index-finger-tip"]?.orientation) ?? [0, 0, 0, 1]);
      const direction = new Quaternion(...orientation).rotateVector(new Vector3(0, 0, -1));
      const targets = typeof pointer.targets === "function" ? pointer.targets() : pointer.targets ?? [];
      slot.pointerHit = nearestHandHit(origin, [direction.x, direction.y, direction.z], pointerLength, targets);
      live(slot, "hand/cursor").setPosition(...(slot.pointerHit?.point ?? origin)).setVisible(true);
      const rayLen = slot.pointerHit ? Math.max(0.001, slot.pointerHit.distance) : pointerLength;
      live(slot, "hand/pointer-ray").setTransform({
        position: [
          origin[0] + direction.x * (rayLen * 0.5),
          origin[1] + direction.y * (rayLen * 0.5),
          origin[2] + direction.z * (rayLen * 0.5),
        ],
        rotation: quaternionToEulerZYX(orientation),
        scale: [0.002, 0.002, rayLen],
      }).setVisible(true);
    } else hideCursor(slot);
    if (thumb && index) {
      const distance = Math.hypot(thumb[0] - index[0], thumb[1] - index[1], thumb[2] - index[2]);
      // Release at a slightly larger distance than the press, so a pinch held at the limit does not flicker.
      if (!slot.pinching && distance <= pinchDistance) { slot.pinching = true; emit(slot, "pinchstart"); }
      else if (slot.pinching && distance > pinchDistance * 1.5) { slot.pinching = false; emit(slot, "pinchend"); }
    } else if (slot.pinching) {
      slot.pinching = false;
      emit(slot, "pinchend");
    }
  };

  const cancelUnused = (): void => {
    for (const [key, entry] of cache) {
      if ((entry.ready && !entry.failed) || slots.some(({ profile }) => profile && "asset" in profile && assetKey(profile.asset) === key)) continue;
      cache.delete(key);
      entry.abort.abort();
    }
  };

  const update = (sample: WebXRFrameSample): void => {
    if (disposed) return;
    const hands = new Map<number, WebXRHandSample>();
    for (const hand of sample.hands) hands.set(hand.id, hand);
    // Create any missing slots before posing the others: adding a slot can replace the scene.
    if (sample.controllers.length > 0) ensureSlot(sample.controllers.length - 1);
    const sourceIds = new Set(sample.controllers.map((controller) => controller.id));
    for (const slot of slots) if (slot.sourceId !== undefined && !sourceIds.has(slot.sourceId)) disconnect(slot);
    sample.controllers.forEach((controller) => {
      const slot = slots.find((candidate) => candidate.sourceId === controller.id) ??
        slots.find((candidate) => candidate.sourceId === undefined)!;
      const connecting = slot.sourceId === undefined;
      slot.sourceId = controller.id;
      slot.handedness = controller.handedness;
      slot.controller = controller;
      if (connecting) emit(slot, "connected");
      updateProfile(slot, controller);
      slot.gripTracked = applyMatrix(slot, "grip", controller.gripMatrix);
      showGrip(slot, slot.gripTracked);
      slot.targetRayTracked = applyMatrix(slot, "target-ray", controller.targetRayMatrix);
      showTargetRay(slot, slot.targetRayTracked);
      updateHand(slot, hands.get(controller.id));
    });
    cancelUnused();
  };

  const clear = (): void => {
    for (const slot of slots) {
      disconnect(slot);
      hideSlot(slot);
    }
    cancelUnused();
  };

  const removers: (() => void)[] = [];
  const runtime = options.runtime;
  if (runtime) {
    // Poses are written before the app simulates and before either eye draws, so nodes are never a frame behind the camera.
    // A runtime written against the earlier interface emits only "frame"; it still drives the rig, once per sample.
    let poseTime: number | undefined;
    removers.push(runtime.on("pose", (event) => { if (event) { poseTime = event.time; update(event.sample); } }));
    removers.push(runtime.on("frame", ({ sample, time }) => { if (time !== poseTime) update(sample); poseTime = undefined; }));
    removers.push(runtime.on("sessionend", () => { poseTime = undefined; clear(); }));
    // After a reference-space reset every pose is stale until the next frame.
    removers.push(runtime.on("reset", () => { for (const slot of slots) invalidate(slot); }));
    // A hidden session delivers no input poses; keep sources connected but hide them until tracked again.
    removers.push(runtime.on("visibilitychange", ({ visibilityState }) => {
      if (visibilityState === "hidden") for (const slot of slots) invalidate(slot);
    }));
    for (const name of SESSION_EVENTS) {
      removers.push(runtime.on(name, ({ inputSource }) => {
        if (!inputSource) return;
        const id = runtime.inputSourceId?.(inputSource);
        const slot = id === undefined ? undefined : slots.find((candidate) => candidate.sourceId === id);
        if (slot) emit(slot, name, inputSource);
      }));
    }
  }

  for (let index = 0; index < initialSlots; index += 1) ensureSlot(index);

  return {
    get slots() { return slots.map((slot) => slot.api); },
    slot: (index) => ensureSlot(index).api,
    byHandedness: (handedness) => slots.find((slot) => slot.sourceId !== undefined && slot.handedness === handedness)?.api,
    update,
    clear,
    dispose() {
      if (disposed) return;
      clear();
      disposed = true;
      for (const entry of cache.values()) entry.abort.abort();
      cache.clear();
      for (const remove of removers) remove();
      // Removing a slot's root also removes everything under it, including nodes the app parented to its grip.
      for (const slot of slots) {
        slot.listeners.clear();
        registry.remove?.(slot.base);
      }
      slots.length = 0;
    }
  };
}

function mixVector([from, to]: readonly [AuraVec3, AuraVec3], t: number): AuraVec3 {
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
}

/** Rotation of a column-major 4x4 rigid transform as a unit quaternion (x, y, z, w). */
function quaternionFromRotationMatrix(m: readonly number[]): AuraQuat {
  const m00 = m[0]!, m10 = m[1]!, m20 = m[2]!;
  const m01 = m[4]!, m11 = m[5]!, m21 = m[6]!;
  const m02 = m[8]!, m12 = m[9]!, m22 = m[10]!;
  const trace = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  // Branch on the largest diagonal term so the divisor stays well away from zero.
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4;
  }
  return normalizedQuaternion([x, y, z, w]);
}

/**
 * Euler angles (x, y, z) of a unit quaternion in the engine's default "ZYX"
 * order, R = Rz * Ry * Rx, which is what a node's `rotation` means. Kept local
 * so the XR entry does not import the scene compiler for one conversion.
 */
function quaternionToEulerZYX(q: AuraQuat): [number, number, number] {
  const [x, y, z, w] = q;
  // Entries of the rotation matrix, named row then column.
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w);
  const m21 = 2 * (x * y + z * w), m22 = 1 - 2 * (x * x + z * z);
  const m31 = 2 * (x * z - y * w), m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
  const pitch = Math.asin(-Math.min(1, Math.max(-1, m31)));
  // At +-90 degrees of pitch, x and z turn about the same axis: put the whole turn in z.
  if (Math.abs(m31) < 0.9999999) return [Math.atan2(m32, m33), pitch, Math.atan2(m21, m11)];
  return [0, pitch, Math.atan2(-m12, m22)];
}

function normalizedQuaternion(q: readonly [number, number, number, number]): AuraQuat {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  return length > 0 && Number.isFinite(length) ? [q[0] / length, q[1] / length, q[2] / length, q[3] / length] : [0, 0, 0, 1];
}
