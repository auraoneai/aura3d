/**
 * K1 patch ops shared by the host mirror (workerNodes.ts) and the render
 * worker. Kept free of registry/query imports so the worker entry stays small.
 */
import type { AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { withShapedText } from "../nodes/text3d.js";
import { AuraWorkerError } from "./workerError.js";
import { WORKER_APP_MEMBER_CALLS, type WorkerAppCall, type WorkerNodePatchOp } from "./workerInternalProtocol.js";
import { nodeHandleExtensionsAll } from "../../contracts/runtimeNodes.js";
import { batchedStateFor, type BatchedMeshStateSnapshot } from "../nodes/batchedState.js";

/**
 * Function-valued node-handle extension members (for example prd09
 * `setInstanceTransforms`, prd08 `teleport`, prd07 `setFog`). Their whole call
 * is replayed; the worker must have the same extension registered.
 */
export function isReplayableExtensionMethod(member: string): boolean {
  return nodeHandleExtensionsAll().some((extension) => extension.member === member);
}

/** Handle methods whose effect can be replayed in the worker. */
export const WORKER_PATCH_METHODS = [
  "setPosition", "setPivot", "setTransform", "translate", "setRotation", "setCenter", "setScale", "setVisible",
  "setText", "setMaterial", "setLight", "setInstances", "setInstanceMatrices",
  // 5.4 N7 guessed-name setters (handleAliases.ts); they write through setLight / setMaterial in the worker.
  "setColor", "setIntensity", "setOpacity", "setEmissive",
  "play", "setAnimation", "setAnimationPose", "setAnimationBinding", "setMorphTarget", "setMorphTargets", "morphInfluence", "setUniform",
  // SG-05 dynamic geometry (particle and FX pools write their attributes every frame).
  "setGeometry", "updateAttribute"
] as const;
/** Handle properties whose assignment can be replayed in the worker. */
export const WORKER_PATCH_PROPERTIES = ["position", "rotation", "scale", "visible", "renderOrder", "frustumCulled"] as const;

export type AuraWorkerPatchMethod = (typeof WORKER_PATCH_METHODS)[number];
export type AuraWorkerPatchProperty = (typeof WORKER_PATCH_PROPERTIES)[number];

/** One replayable change. Ops apply in order; `camera` replaces the scene camera spec. */
export type AuraWorkerNodePatchOp =
  | { readonly id: string; readonly call: AuraWorkerPatchMethod | (string & {}); readonly args: readonly unknown[] }
  | { readonly id: string; readonly set: AuraWorkerPatchProperty; readonly value: unknown }
  | { readonly camera: AuraSceneSnapshot["camera"] }
  /** A host repaint of a live image texture (`texture.canvas`): its full RGBA8 pixels, top row first. */
  | { readonly texture: string; readonly width: number; readonly height: number; readonly data: Uint8ClampedArray | Uint8Array }
  /** 5.4: the host's current copy of a batched / instanced mesh state (`setMatrixAt`, `addInstance`, `setCount` writes). */
  | { readonly batched: string; readonly state: BatchedMeshStateSnapshot }
  /** 5.4: an app-level runtime control replayed in the worker (see {@link WORKER_APP_CALLS}). */
  | { readonly app: AuraWorkerAppCall; readonly args: readonly unknown[] }
  /** 5.5.6: structural scene-graph additions/removals (`app.nodes.add` / `remove` / `clear`) replayed in order. */
  | { readonly structural: "add"; readonly node: AuraSceneNode; readonly options?: { readonly parent?: string } }
  | { readonly structural: "remove"; readonly id: string }
  | { readonly structural: "clear" };

/**
 * 5.4: app members a worker app forwards to the render worker: the output (tone mapping, exposure), the runtime
 * post-effect overrides, custom post passes, the atmosphere (fog, sky, wetness), runtime effects and the lighting environment. They apply to the worker renderer between frames, like node patches.
 */
export const WORKER_APP_CALLS = [
  "setOutput", "post.setEffect", "post.setEffectEnabled", "post.setQualityTier", "post.setPassUniform",
  // `post.addPostPass` carries [token, pass]; the host's release posts `post.removePostPass` [token].
  "post.addPostPass", "post.removePostPass", "post.setChain", "post.addChain", "post.editChain",
  // `app.atmosphere` fog/sky/wetness: replayed into the worker's PRD-07 atmosphere (and again after a remount).
  "atmosphere.setFog", "atmosphere.setSky", "atmosphere.setWetness",
  // `app.effects`: starts carry a host token first ([token, ...args]); `effects.handle` is [token, method, ...args].
  "effects.burst", "effects.spawn", "effects.trail", "effects.decal", "effects.handle",
  "effects.registerPreset", "effects.setRuntime", "effects.clear",
  // `app.lighting`: the environment term (scale, yaw, runtime swap) and probe / irradiance refresh requests.
  "lighting.setEnvironmentIntensity", "lighting.setEnvironmentRotation", "lighting.setEnvironment",
  "lighting.setShadowAutoUpdate", "lighting.requestShadowUpdate",
  "lighting.updateProbe", "lighting.rebakeIrradiance"
] as const;
export type AuraWorkerAppCall = (typeof WORKER_APP_CALLS)[number];
const WORKER_APP_CALL_SET = new Set<string>([...WORKER_APP_CALLS, ...WORKER_APP_MEMBER_CALLS]);

/** Worker-side target of a `texture` op (see workerRuntime.ts). */
export interface AuraWorkerPatchTextureTarget {
  readonly width: number;
  readonly height: number;
  write(data: Uint8ClampedArray | Uint8Array): void;
}

export const WORKER_PATCH_METHOD_SET = new Set<string>(WORKER_PATCH_METHODS);
export const WORKER_PATCH_PROPERTY_SET = new Set<string>(WORKER_PATCH_PROPERTIES);
/** Reads that are answered by the host mirror without a patch. */
export const WORKER_HOST_READS = new Set<string>([
  "id", "kind", "name", "tags", "version", "position", "pivot", "rotation", "scale", "visible", "renderOrder", "frustumCulled",
  "layers", "userData", "bounds", "snapshot", "effects", "morphTargets", "animationPose", "importedAssetEvidence",
  "getWorldPosition", "getWorldQuaternion", "getWorldScale", "toJSON", "then",
  "getWorldDirection", "localToWorld", "worldToLocal"
]);

const ownedPatchBuffers = new WeakSet<ArrayBuffer>();

/**
 * Mark a privately cloned `ArrayBuffer` as owned by the worker patch queue so
 * `postMessage` can transfer it zero-copy without detaching caller-retained views.
 */
export function markWorkerOwnedBuffer(buffer: ArrayBufferLike | undefined): void {
  if (buffer instanceof ArrayBuffer && buffer.byteLength > 0) ownedPatchBuffers.add(buffer);
}

/** `setInstances` arguments as numbers: nine per instance (position, rotation, scale), and colours as 0xRRGGBB. */
interface PackedInstances { readonly packedInstances: Float64Array; readonly packedColors?: Uint32Array }
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Page side: a crowd's instance list as one transferred array instead of thousands of cloned objects. Undefined when an
 * instance has any other member or a colour is not `#rrggbb`; the list is then sent as it is.
 */
export function packWorkerInstances(args: readonly unknown[]): [PackedInstances] | undefined {
  const [transforms, colors] = args as [readonly Record<string, unknown>[] | undefined, readonly unknown[] | undefined];
  if (args.length > 2 || !Array.isArray(transforms) || transforms.length === 0 || (colors !== undefined && !Array.isArray(colors))) return undefined;
  const values = new Float64Array(transforms.length * 9);
  let at = 0;
  for (const transform of transforms) {
    if (!transform || typeof transform !== "object") return undefined;
    let members = 0;
    for (const key in transform) { if (key !== "position" && key !== "rotation" && key !== "scale") return undefined; members += 1; }
    if (members !== 3) return undefined;
    for (const vector of [transform.position, transform.rotation, transform.scale] as readonly unknown[]) {
      if (!Array.isArray(vector) || vector.length !== 3) return undefined;
      for (let axis = 0; axis < 3; axis += 1) {
        const value = vector[axis] as unknown;
        if (typeof value !== "number") return undefined;
        values[at++] = value;
      }
    }
  }
  let packedColors: Uint32Array | undefined;
  if (colors) {
    packedColors = new Uint32Array(colors.length);
    const known = new Map<string, number>();
    for (let i = 0; i < colors.length; i += 1) {
      const color = colors[i] as unknown;
      if (typeof color !== "string") return undefined;
      let value = known.get(color);
      if (value === undefined) {
        if (!HEX_COLOR.test(color)) return undefined;
        known.set(color, value = Number.parseInt(color.slice(1), 16));
      }
      packedColors[i] = value;
    }
    markWorkerOwnedBuffer(packedColors.buffer);
  }
  markWorkerOwnedBuffer(values.buffer);
  return [{ packedInstances: values, ...(packedColors ? { packedColors } : {}) }];
}

/** Worker side of {@link packWorkerInstances}; other arguments are returned unchanged. */
export function unpackWorkerInstances(args: readonly unknown[]): readonly unknown[] {
  const packed = args[0] as PackedInstances | undefined;
  if (!(packed?.packedInstances instanceof Float64Array)) return args;
  const v = packed.packedInstances;
  const transforms: unknown[] = new Array(v.length / 9);
  for (let i = 0, at = 0; i < transforms.length; i += 1, at += 9) {
    transforms[i] = { position: [v[at], v[at + 1], v[at + 2]], rotation: [v[at + 3], v[at + 4], v[at + 5]], scale: [v[at + 6], v[at + 7], v[at + 8]] };
  }
  // The renderer's colour parser reads 0xRRGGBB as it reads the same `#rrggbb`.
  return packed.packedColors ? [transforms, Array.from(packed.packedColors)] : [transforms];
}

/** Collect unique patch-owned `ArrayBuffer`s safe to pass in the `postMessage` transfer list. */
export function collectWorkerPatchTransferables(ops: readonly WorkerNodePatchOp[]): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const addView = (view: unknown): void => {
    if (!ArrayBuffer.isView(view)) return;
    const { buffer } = view;
    if (buffer instanceof ArrayBuffer && buffer.byteLength > 0 && ownedPatchBuffers.has(buffer)) {
      seen.add(buffer);
    }
  };
  const walkOwnedArgs = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (ArrayBuffer.isView(value)) { addView(value); return; }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) walkOwnedArgs(value[i]);
      return;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return;
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) walkOwnedArgs(record[key]);
  };
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (!op || typeof op !== "object") continue;
    if ("texture" in op) {
      addView(op.data);
    } else if ("batched" in op) {
      const s = op.state;
      if (s && typeof s === "object") {
        addView(s.matrices);
        addView(s.colors);
        addView(s.geometryIds);
        addView(s.alive);
        addView(s.visible);
      }
    } else if ("call" in op) {
      walkOwnedArgs(op.args);
    }
  }
  return seen.size > 0 ? [...seen] : [];
}

/** Absolute writes: a later op with the same key makes an earlier one redundant. */
export function coalesceKey(op: WorkerNodePatchOp): string | undefined {
  if ("camera" in op) return "camera";
  if ("uniforms" in op || "record" in op || "renderSource" in op) return undefined;
  if ("model" in op) {
    if (op.token !== undefined) return undefined;
    if (op.call === "materials.setMaterialOverrides" || op.call === "materials.setMaterialVariant") return `${op.model}\u0000${op.call}`;
    if (op.call === "materials.setEmissive" || op.call === "animation.pose.setLocalRotation") return `${op.model}\u0000${op.call}\u0000${String(op.args[0])}`;
    return undefined;
  }
  if ("structural" in op) return undefined;
  if ("app" in op) {
    switch (op.app) {
      case "setPerformanceQuality":
      case "setOutputOverlay":
      case "setPixelRatio":
      case "setClearColor": return `\u0000app\u0000${op.app}`;
      case "setOutput": return "\u0000app\u0000setOutput";
      case "post.setQualityTier": return "\u0000app\u0000post.setQualityTier";
      case "post.setEffectEnabled": return `\u0000app\u0000post.setEffectEnabled\u0000${String(op.args[0])}`;
      case "post.setPassUniform": return `\u0000app\u0000post.setPassUniform\u0000${String(op.args[0])}\u0000${String(op.args[1])}`;
      case "atmosphere.setWetness": return op.args.length <= 1 ? "\u0000app\u0000atmosphere.setWetness" : undefined;
      case "lighting.setEnvironmentIntensity": return "\u0000app\u0000lighting.setEnvironmentIntensity";
      case "lighting.setEnvironmentRotation": return "\u0000app\u0000lighting.setEnvironmentRotation";
      default: return undefined;
    }
  }
  if ("batched" in op) return `\u0000batched\u0000${op.batched}`;
  if ("texture" in op) return `\u0000texture\u0000${op.texture}`;
  if ("set" in op) {
    const field = op.set === "visible" ? "visible" : op.set;
    return `${op.id}\u0000${field}`;
  }
  switch (op.call) {
    case "setPosition": return `${op.id}\u0000position`;
    case "setCenter": return `${op.id}\u0000center`;
    // Screen-plane sprite rotation and three-axis transforms are independent.
    case "setRotation": return op.args.length === 1 ? `${op.id}\u0000spriteRotation` : `${op.id}\u0000rotation`;
    case "setScale": return `${op.id}\u0000scale`;
    case "setVisible": return `${op.id}\u0000visible`;
    case "setText": return `${op.id}\u0000text`;
    case "setMaterial": return `${op.id}\u0000material`;
    case "setColor": return `${op.id}\u0000color`;
    case "setOpacity": return `${op.id}\u0000opacity`;
    case "setEmissive": return `${op.id}\u0000emissive`;
    case "setIntensity": return `${op.id}\u0000intensity`;
    case "setLight": {
      if ((op.args[0] as { shadow?: unknown } | undefined)?.shadow !== undefined) return undefined;
      const transition = (op.args[1] as { readonly transitionSeconds?: number } | undefined)?.transitionSeconds ?? 0;
      return `${op.id}\u0000light\u0000${String(transition)}`;
    }
    case "updateAttribute": {
      const offset = (op.args[1] as { readonly offset?: number } | undefined)?.offset ?? 0;
      return `${op.id}\u0000attr\u0000${String(op.args[0])}\u0000${String(offset)}`;
    }
    case "setInstanceMatrices":
    case "setInstanceTransforms": return `${op.id}\u0000instanceMatrices`;
    case "setAnimationPose": return `${op.id}\u0000animationPose`;
    case "setMorphTarget": return `${op.id}\u0000morph\u0000${String(op.args[0])}`;
    case "setUniform": return `${op.id}\u0000uniform\u0000${String(op.args[0])}`;
    default: return undefined;
  }
}

/**
 * Worker side: replay ops on the registry the renderer reads. Every op is
 * attempted; the first failure is rethrown (recoverable) after the rest ran,
 * so one stale id does not drop a whole frame of movement.
 */
export function applyWorkerNodePatch(registry: AuraRuntimeNodeRegistry | undefined, scene: AuraSceneSnapshot | undefined, ops: readonly WorkerNodePatchOp[],
  textures?: (id: string) => AuraWorkerPatchTextureTarget | undefined,
  appCall?: (call: WorkerAppCall, args: readonly unknown[]) => void,
  handleStructure?: (registry: AuraRuntimeNodeRegistry, op: Extract<WorkerNodePatchOp, { structural: string }>) => boolean,
  /** Scene data outside the registry: material uniforms, world records and the camera of an app-backed renderer. */
  handleData?: (op: Extract<WorkerNodePatchOp, { uniforms: number } | { record: string } | { model: string } | { renderSource: unknown } | { camera: AuraSceneSnapshot["camera"] }>) => boolean): number {
  if (!Array.isArray(ops)) throw new AuraWorkerError("Worker patch ops must be an array.", "invalid-patch", "recoverable");
  let applied = 0;
  let failure: unknown;
  for (const op of ops) {
    try {
      if (!op || typeof op !== "object") throw new Error("Worker patch op must be an object.");
      if ("uniforms" in op || "record" in op || "model" in op || "renderSource" in op) {
        if (!handleData?.(op)) throw new AuraWorkerError("This worker renderer does not accept scene data patches.", "patch-unsupported", "recoverable");
        applied += 1;
        continue;
      }
      if ("camera" in op) {
        // Written into the mounted camera object; replacing the object would detach the compiled scene from later writes.
        if (handleData?.(op)) { applied += 1; continue; }
        if (!scene) throw new Error("Worker scene is not mounted.");
        (scene as { camera: AuraSceneSnapshot["camera"] }).camera = op.camera;
        applied += 1;
        continue;
      }
      if ("app" in op) {
        if (typeof op.app !== "string" || !WORKER_APP_CALL_SET.has(op.app) || !Array.isArray(op.args)) throw new Error(`Worker patch cannot call app.${String(op.app)}().`);
        if (!appCall) throw new AuraWorkerError("This worker renderer does not accept app calls.", "patch-unsupported", "recoverable");
        appCall(op.app, op.args);
        applied += 1;
        continue;
      }
      if ("batched" in op) {
        const state = typeof op.batched === "string" ? batchedStateFor(op.batched) : undefined;
        if (!state || op.state?.kind !== "aura-worker-batched-state" || op.state.id !== op.batched) throw new Error(`Worker batched state ${String(op.batched)} is not part of the mounted scene.`);
        state.syncFromWorkerSnapshot(op.state);
        applied += 1;
        continue;
      }
      if ("texture" in op) {
        const target = typeof op.texture === "string" ? textures?.(op.texture) : undefined;
        if (!target) throw new Error(`Worker texture ${String(op.texture)} is not a live image texture of the mounted scene.`);
        if (op.width !== target.width || op.height !== target.height || !(op.data instanceof Uint8ClampedArray || op.data instanceof Uint8Array)) {
          throw new Error(`Worker texture ${op.texture} update must keep its ${target.width}x${target.height} RGBA8 size.`);
        }
        target.write(op.data);
        applied += 1;
        continue;
      }
      if (!registry) throw new AuraWorkerError("This worker renderer does not expose runtime nodes; node patches are unavailable.", "patch-unsupported", "recoverable");
      if ("structural" in op) {
        if (handleStructure?.(registry, op)) { applied += 1; continue; }
        const mutableRegistry = registry as AuraRuntimeNodeRegistry & {
          add?: (node: AuraSceneNode, options?: { readonly parent?: string }) => unknown;
          remove?: (id: string) => boolean;
          clear?: () => void;
        };
        if (op.structural === "add") {
          if (typeof mutableRegistry.add !== "function") throw new AuraWorkerError("This worker renderer does not support runtime node additions.", "patch-unsupported", "recoverable");
          mutableRegistry.add(op.node, op.options);
        } else if (op.structural === "remove") {
          if (typeof mutableRegistry.remove !== "function") throw new AuraWorkerError("This worker renderer does not support runtime node removals.", "patch-unsupported", "recoverable");
          mutableRegistry.remove(op.id);
        } else if (op.structural === "clear") {
          if (typeof mutableRegistry.clear === "function") {
            mutableRegistry.clear();
          } else if (typeof mutableRegistry.remove === "function") {
            for (const id of [...registry.ids()]) mutableRegistry.remove(id);
          } else {
            throw new AuraWorkerError("This worker renderer does not support runtime node removals.", "patch-unsupported", "recoverable");
          }
        } else {
          throw new Error("Unknown structural worker patch op.");
        }
        applied += 1;
        continue;
      }
      if (typeof op.id !== "string") throw new Error("Worker patch op needs a node id.");
      const handle = registry.require(op.id);
      if ("set" in op) {
        if (!WORKER_PATCH_PROPERTY_SET.has(op.set)) throw new Error(`Worker patch cannot assign node.${String(op.set)}.`);
        Reflect.set(handle, op.set, op.value, handle);
      } else {
        if (typeof op.call !== "string" || !Array.isArray(op.args)
          || (!WORKER_PATCH_METHOD_SET.has(op.call) && !isReplayableExtensionMethod(op.call))) throw new Error(`Worker patch cannot call node.${String((op as { call?: unknown }).call)}().`);
        const method = Reflect.get(handle, op.call, handle);
        if (typeof method !== "function") throw new Error(`node.${op.call}() is not available in the render worker (its extension or quality flag is missing there).`);
        if (op.call === "setText" && op.args[1]) withShapedText(op.args[1] as Parameters<typeof withShapedText>[0], () => handle.setText!(op.args[0] as string));
        else (method as (...args: unknown[]) => unknown).apply(handle, (op.call === "setInstances" ? unpackWorkerInstances(op.args) : op.args) as unknown[]);
      }
      applied += 1;
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== undefined) {
    if (failure instanceof AuraWorkerError) throw new AuraWorkerError(failure.message, failure.code, "recoverable");
    throw new AuraWorkerError(`Worker node patch failed: ${failure instanceof Error ? failure.message : String(failure)}`, "invalid-patch", "recoverable");
  }
  return applied;
}
