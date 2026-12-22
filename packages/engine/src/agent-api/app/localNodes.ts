/**
 * Runtime node handles without a scene registry: for the lazily booting `createAuraApp` facade until its core app
 * mounts, and for the direct WebGL2 kernel, which has no other registry. Handles answer transforms, hierarchy and
 * world queries synchronously, exactly as the mounted registry does.
 */
import type { AuraColor, AuraMaterialSpec, AuraSceneNode, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import type { AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry } from "../nodes/types/runtime.js";
import type { AuraRuntimeNodeEffectAttachment, RuntimeNodeMorphTargetWeights } from "../RuntimeNodeHandle.js";
import type { AuraEulerOrder, AuraQuat } from "../../contracts/sceneGraph.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { assertValidPivot } from "../pivotGuard.js";
import {
  columnOf, composeMat4, decomposeMat4, eulerOfColumns, identityMat4, invertAffine, lookAtColumns, multiplyMat4,
  quaternionOfColumns, rotationColumns, transformPoint, type Columns, type Mat4
} from "../nodeTransformMath.js";
import { forwarding } from "./forwarding.js";
import { PENDING_RUNTIME_HANDLE_LIVE } from "./pendingHandleKey.js";

type Handle = AuraRuntimeNodeHandle;
type Visit = (handle: Handle) => boolean | void;

/** One scene node: authored and runtime state, plus what has to be replayed onto the core handle at mount. */
export interface LocalNode {
  readonly node: AuraSceneNode;
  /** Runtime id; nodes without one keep the hierarchy together but have no handle. */
  readonly id?: string;
  readonly kind: AuraSceneNode["kind"];
  readonly name?: string;
  readonly tags: readonly string[];
  position: AuraVec3;
  pivot: AuraVec3;
  rotation: AuraVec3;
  scale: number | AuraVec3;
  quaternion?: AuraQuat;
  readonly rotationOrder?: AuraEulerOrder;
  lookAt?: AuraVec3;
  visible: boolean;
  renderOrder: number;
  frustumCulled: boolean;
  /** Layer mask (three.js Layers; default channel 0). */
  mask: number;
  readonly userData: Record<string, unknown>;
  material?: AuraMaterialSpec;
  morphs: Record<string, number>;
  /** Attached effects, handed to the core handle at mount. */
  effects: AuraRuntimeNodeEffectAttachment[];
  /** The latest `setInstances` / `setInstanceMatrices` call. */
  instances?: { readonly method: "setInstances" | "setInstanceMatrices"; readonly args: readonly unknown[] };
  version: number;
  /** The transform changed since the scene was authored. */
  moved: boolean;
  parent?: LocalNode;
  children: LocalNode[];
  /** Removed, or its scene was replaced: the handle is retired, as a core handle would be. */
  retired?: boolean;
  /** Other writes in call order, for the core handle. */
  readonly calls: Array<(target: Handle) => void>;
  /** The core handle once the app has mounted. */
  live?: Handle;
  handle?: Handle;
}

export interface LocalNodeHost {
  readonly index: Map<string, LocalNode>;
  /** Called before a write takes effect; `feature` names a write the owner may not support. */
  onWrite?(entry: LocalNode, feature?: string): void;
  /** Pre-mount `attach` calls, for the replay. */
  onAttach?(parent: LocalNode, child: LocalNode): void;
  /** A method this module does not implement. */
  method(entry: LocalNode, key: string): ((...args: unknown[]) => unknown) | undefined;
}

const retiredError = (id: string | undefined): Error =>
  Object.assign(new Error(`RUNTIME_NODE_RETIRED: runtime node "${id}" is no longer mounted.`), { code: "RUNTIME_NODE_RETIRED" });

/** Copies plain arrays and objects, so a queued call keeps the values it was given. */
export function cloneArg<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneArg) as unknown as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneArg(entry)])) as T;
  }
  return value;
}

/** The scene's nodes as entries, linked to their parents; `index` receives those with a runtime id. */
export function collectLocalNodes(nodes: readonly AuraSceneNode[], index: Map<string, LocalNode>, parent?: LocalNode): LocalNode[] {
  return nodes.flatMap((node) => {
    if (!node || typeof node !== "object") return [];
    const spec = node as AuraTransformSpec & Partial<LocalNode> & {
      readonly kind: AuraSceneNode["kind"]; readonly children?: readonly AuraSceneNode[]; readonly layers?: number;
      readonly runtime?: { readonly id?: string; readonly tags?: readonly string[] };
    };
    assertValidPivot(spec.pivot);
    const entry: LocalNode = {
      node, id: spec.runtime?.id || undefined, kind: spec.kind, name: spec.name, tags: [...(spec.runtime?.tags ?? [])],
      position: spec.position ?? [0, 0, 0], pivot: spec.pivot ?? [0, 0, 0], rotation: spec.rotation ?? [0, 0, 0], scale: spec.scale ?? 1,
      quaternion: spec.quaternion, rotationOrder: spec.rotationOrder, lookAt: spec.lookAt,
      visible: true, renderOrder: spec.renderOrder ?? 0, frustumCulled: spec.frustumCulled ?? true, mask: typeof spec.layers === "number" ? spec.layers >>> 0 : 1,
      userData: { ...spec.userData }, material: spec.material, morphs: {}, effects: [], version: 0, moved: false, parent, children: [], calls: []
    };
    if (entry.id) index.set(entry.id, entry);
    parent?.children.push(entry);
    return [entry, ...(spec.kind === "group" ? collectLocalNodes(spec.children ?? [], index, entry) : [])];
  });
}

/** World matrix of an entry: parent world x own local, composed as the mounted registry composes it. */
export function localNodeWorld<T extends Mat4>(entry: LocalNode, out: T, size: AuraVec3 = [1, 1, 1]): T {
  const { position, pivot, lookAt, scale } = entry;
  // An unparented model or primitive's own lookAt turns it in place; other nodes keep their rotation.
  const rotation = lookAt && !entry.parent && (entry.kind === "model" || entry.kind === "primitive")
    ? lookAtColumns(position.map((c, i) => c + pivot[i]!), lookAt)
    : rotationColumns(entry.rotation, entry.rotationOrder, entry.quaternion);
  const scales = size.map((c, i) => c * (typeof scale === "number" ? scale : scale[i]!));
  if (!entry.parent) return composeMat4(out, position, rotation, scales, pivot);
  return multiplyMat4(out, localNodeWorld(entry.parent, identityMat4()), composeMat4(identityMat4(), position, rotation, scales, pivot));
}

const world = (entry: LocalNode): Mat4 => localNodeWorld(entry, identityMat4());

/** Retire an entry and its sub-tree, as removing a core node does. */
export function retireLocalNode(entry: LocalNode, index: Map<string, LocalNode>): void {
  const siblings = entry.parent?.children;
  if (siblings?.includes(entry)) siblings.splice(siblings.indexOf(entry), 1);
  const visit = (node: LocalNode): void => {
    node.retired = true;
    if (node.id && index.get(node.id) === node) index.delete(node.id);
    node.children.forEach(visit);
  };
  visit(entry);
}

/** Depth-first walk over the entries with a handle; `false` from the callback stops it. */
function walk(entry: LocalNode, visit: Visit, host: LocalNodeHost, visibleOnly?: boolean): boolean {
  if (visibleOnly && !entry.visible) return true;
  return (!entry.id || visit(localNodeHandle(entry, host)) !== false) && entry.children.every((child) => walk(child, visit, host, visibleOnly));
}

function assertVec3(value: AuraVec3, message: string): void {
  if (value.length !== 3 || !value.every(Number.isFinite)) throw new RangeError(`Aura3D ${message}.`);
}

/** The handle of an entry; it forwards to `entry.live` once the core app has mounted. */
export function localNodeHandle(entry: LocalNode, host: LocalNodeHost): Handle {
  if (entry.handle) return entry.handle;
  // A handle whose node was removed before the mount (or whose scene was replaced) is retired, as on the core.
  const write = (replay?: (target: Handle) => void, feature?: string): Handle => {
    if (entry.retired) throw retiredError(entry.id);
    host.onWrite?.(entry, feature);
    if (replay) entry.calls.push(replay);
    entry.version += 1;
    return handle;
  };
  const transform = (change: Partial<LocalNode>): Handle => {
    write(undefined, change.rotation ? "rotation" : undefined);
    entry.moved = true;
    Object.assign(entry, change);
    return handle;
  };
  const setMask = (mask: number): void => { write((target) => { target.layers.mask = mask >>> 0; }); entry.mask = mask >>> 0; };
  const onChannel = (change: (bit: number) => void) => (channel: number): void => {
    if (Number.isInteger(channel) && channel >= 0 && channel <= 31) change(1 << channel);
  };
  const layers = {
    get mask() { return entry.mask; },
    set mask(value: number) { setMask(value); },
    set: onChannel(setMask),
    enable: onChannel((bit) => setMask(entry.mask | bit)),
    disable: onChannel((bit) => setMask(entry.mask & ~bit)),
    toggle: onChannel((bit) => setMask(entry.mask ^ bit)),
    enableAll: () => setMask(-1),
    disableAll: () => setMask(0),
    test: (other: { readonly mask: number }) => (entry.mask & other.mask) !== 0,
    isEnabled: (channel: number) => { let on = false; onChannel((bit) => { on = (entry.mask & bit) !== 0; })(channel); return on; }
  };
  const traverse = (visit: Visit, visibleOnly?: boolean): void => { walk(entry, visit, host, visibleOnly); };
  const find = (matches: (candidate: Handle) => boolean): Handle | undefined => {
    let found: Handle | undefined;
    traverse((candidate) => (matches(candidate) ? (found = candidate, false) : undefined));
    return found;
  };
  const setMorph = (name: string, weight: number): Handle => {
    write((target) => { target.setMorphTarget(name, weight); }, "setMorphTarget");
    entry.morphs[name] = weight;
    return handle;
  };
  const setMorphs = (weights: RuntimeNodeMorphTargetWeights): Handle => {
    const copy = { ...weights } as Record<string, number>;
    write((target) => { target.setMorphTargets(copy); }, "setMorphTargets");
    entry.morphs = { ...copy };
    return handle;
  };
  const setInstances = (method: NonNullable<LocalNode["instances"]>["method"], args: readonly unknown[]): Handle => {
    write(undefined, method);
    entry.instances = { method, args };
    return handle;
  };
  /** Euler rotation of world-space columns, in the parent's space. */
  const localEuler = (columns: Columns, parent: LocalNode | undefined): AuraVec3 => {
    const basis = parent && decomposeMat4(world(parent)).rotation;
    return eulerOfColumns(basis ? columns.map((c) => basis.map((axis) => axis[0]! * c[0]! + axis[1]! * c[1]! + axis[2]! * c[2]!)) as unknown as Columns : columns, entry.rotationOrder);
  };
  const methods: Record<string, (...args: never[]) => unknown> = {
    setPosition: (x: number, y: number, z: number) => transform({ position: [x, y, z] }),
    setPivot: (x: number, y: number, z: number) => transform({ pivot: [x, y, z] }),
    translate: (x: number, y: number, z: number) => transform({ position: [entry.position[0] + x, entry.position[1] + y, entry.position[2] + z] }),
    // One angle is a sprite's screen rotation, which only the core handle knows.
    setRotation: (x: number, y?: number, z?: number) => y === undefined || z === undefined
      ? write((target) => { (target.setRotation as (...angles: unknown[]) => unknown)(x, y, z); }, "setRotation")
      : transform({ rotation: [x, y, z] }),
    setScale: (scale: number | AuraVec3) => transform({ scale: cloneArg(scale) }),
    setTransform: ({ position, rotation, scale, pivot }: AuraTransformSpec & { readonly pivot?: AuraVec3 }) =>
      transform(Object.fromEntries(Object.entries(cloneArg({ position, rotation, scale, pivot })).filter(([, value]) => value !== undefined))),
    setVisible(value: boolean) { write((target) => { target.setVisible(Boolean(value)); }); entry.visible = Boolean(value); return handle; },
    setMaterial(material: AuraMaterialSpec) { write((target) => { target.setMaterial(material); }); entry.material = material; return handle; },
    setInstances: (transforms: readonly AuraTransformSpec[], colors?: readonly AuraColor[]) => setInstances("setInstances", [cloneArg(transforms), colors && [...colors]]),
    setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array) {
      const n = Math.max(0, count | 0);
      return setInstances("setInstanceMatrices", [matrices.slice(0, n * 16), n, rgba?.slice(0, n * 4)]);
    },
    setMorphTarget: setMorph,
    setMorphTargets: setMorphs,
    morphTargets: () => ({ ...entry.morphs }),
    morphInfluence: (name: string, weight?: number) => weight === undefined ? entry.morphs[name] ?? 0 : setMorph(name, weight),
    attachEffect(effect: AuraRuntimeNodeEffectAttachment) { write(undefined, "attachEffect"); entry.effects.push(effect); return handle; },
    effects: () => [...entry.effects],
    // Only a mounted node has these; until then there is nothing to report.
    animationPose: () => undefined,
    importedAssetEvidence: () => undefined,
    part: () => undefined,
    bounds() {
      const center = columnOf(world(entry), 3), at = (offset: number): AuraVec3 => [center[0] + offset, center[1] + offset, center[2] + offset];
      return { min: at(-0.5), max: at(0.5), center, size: [1, 1, 1], radius: Math.sqrt(0.75) };
    },
    traverse: (visit: Visit) => traverse(visit),
    traverseVisible: (visit: Visit) => traverse(visit, true),
    traverseAncestors(visit: Visit) {
      for (let parent = entry.parent; parent; parent = parent.parent) if (parent.id && visit(localNodeHandle(parent, host)) === false) return;
    },
    getObjectById: (id: string) => find((candidate) => candidate.id === id),
    getObjectByName: (name: string) => find((candidate) => candidate.name === name),
    getObjectByProperty: (name: string, value: unknown) => find((candidate) => {
      const own = (candidate as unknown as Record<string, unknown>)[name];
      return (own !== undefined && typeof own !== "function" ? own : candidate.userData[name]) === value;
    }),
    // Turns the forward axis (-Z) toward a world point, written as the Euler rotation like the mounted handle's lookAt.
    lookAt(target: AuraVec3, up: AuraVec3 = [0, 1, 0]) {
      assertVec3(target, "lookAt requires a finite vec3 target");
      assertVec3(up, "lookAt requires a finite vec3 up vector");
      if (entry.retired) throw retiredError(entry.id);
      const eye = columnOf(world(entry), 3);
      return Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) < 1e-12
        ? handle : transform({ rotation: localEuler(lookAtColumns(eye, target, up), entry.parent) });
    },
    getWorldPosition: () => columnOf(world(entry), 3),
    getWorldQuaternion: () => quaternionOfColumns(decomposeMat4(world(entry)).rotation),
    getWorldScale: () => decomposeMat4(world(entry)).scale,
    getWorldDirection() {
      const back = columnOf(world(entry), 2), length = Math.hypot(...back);
      return length > 0 ? [-back[0] / length, -back[1] / length, -back[2] / length] : [0, 0, -1];
    },
    localToWorld(point: AuraVec3) { assertVec3(point, "localToWorld requires a finite vec3"); return transformPoint(world(entry), point); },
    worldToLocal(point: AuraVec3) {
      assertVec3(point, "worldToLocal requires a finite vec3");
      const inverse = invertAffine(world(entry));
      return inverse ? transformPoint(inverse, point) : [0, 0, 0];
    },
    // three.js Object3D.attach: the child keeps its world transform under the new parent.
    attach(childHandle: Handle) {
      const child = host.index.get(childHandle.id);
      if (!child) return write((target) => { target.attach(childHandle); });
      if (entry.retired) throw retiredError(entry.id);
      if (child === entry) throw new Error("Aura3D attach() cannot attach a node to itself.");
      for (let ancestor: LocalNode | undefined = entry; ancestor; ancestor = ancestor.parent) {
        if (ancestor === child) throw new Error("PARENTED_TRANSFORM_CYCLE: cannot attach an ancestor beneath its descendant.");
      }
      const inverse = invertAffine(world(entry), 1e-12);
      if (!inverse) throw new RangeError("PARENTED_TRANSFORM_UNSUPPORTED: parent world matrix is singular.");
      host.onWrite?.(child, "rotation");
      const local = multiplyMat4(identityMat4(), inverse, world(child)), { rotation, scale } = decomposeMat4(local), { pivot } = child;
      // Undo the pivot term, so composing the new transform with the same pivot gives `local` again.
      const pivoted = transformPoint(local, pivot);
      const siblings = child.parent?.children;
      siblings?.splice(siblings.indexOf(child), 1);
      Object.assign(child, {
        position: pivoted.map((c, i) => c - pivot[i]!), rotation: eulerOfColumns(rotation, child.rotationOrder), scale,
        quaternion: undefined, lookAt: undefined, parent: entry, moved: true, version: child.version + 1
      });
      entry.children.push(child);
      entry.version += 1;
      host.onAttach?.(entry, child);
      return handle;
    },
    snapshot() {
      const { id, kind, name, tags, visible, instances, morphs, effects } = entry, args = instances?.args;
      return {
        id, kind, name, tags, visible, ...cloneArg({ position: entry.position, pivot: entry.pivot, rotation: entry.rotation, scale: entry.scale }),
        ...(instances?.method === "setInstances" ? { instances: args![0] } : args ? { instanceMatrices: args[0], ...(args[2] ? { instanceRgba: args[2] } : {}) } : {}),
        ...(Object.keys(morphs).length ? { morphTargets: { ...morphs } } : {}),
        ...(effects.length ? { effects: [...effects] } : {})
      };
    }
  };
  const fields = "id kind name tags version position pivot rotation scale visible renderOrder frustumCulled userData".split(" ");
  const handle: Handle = entry.handle = forwarding<Handle>(() => entry.live, (key) =>
    key === "layers" ? layers
      : fields.includes(key) ? (Array.isArray(entry[key as "position"]) && key !== "tags" ? [...entry[key as "position"]] : entry[key as "position"])
        : methods[key] ?? host.method(entry, key), {
    own: {
      get [PENDING_RUNTIME_HANDLE_LIVE]() { return entry.live; },
      // Two members of this handle only; the core handle has no counterpart.
      setMorphWeights: (weights: RuntimeNodeMorphTargetWeights | readonly number[]) => Array.isArray(weights) ? handle : handle.setMorphTargets(weights as RuntimeNodeMorphTargetWeights),
      detachEffect(effect: string | AuraRuntimeNodeEffectAttachment) {
        const idOf = (value: unknown): unknown => typeof value === "string" ? value : (value as { readonly id?: string }).id;
        if (!entry.live) {
          write();
          entry.effects = entry.effects.filter((attached) => attached !== effect && (idOf(effect) === undefined || idOf(attached) !== idOf(effect)));
        }
        return handle;
      }
    },
    has: (key) => key === "layers" || fields.includes(key) || Boolean(methods[key] ?? host.method(entry, key)),
    set(key, value) {
      const setter = { position: "setPosition", rotation: "setRotation", scale: "setScale", visible: "setVisible" }[key];
      if (setter) methods[setter]!(...(setter === "setScale" || setter === "setVisible" ? [value] : value as AuraVec3) as never[]);
      else if (key === "renderOrder" || key === "frustumCulled") {
        write((target) => { Object.assign(target, { [key]: value }); });
        Object.assign(entry, { [key]: value });
      } else return false;
      return true;
    }
  });
  return handle;
}

/** `ids` / `has` / `get` / `require` / `all` over the indexed entries. */
export function localNodeRegistry(host: LocalNodeHost): Pick<AuraRuntimeNodeRegistry<Handle>, "ids" | "has" | "get" | "require" | "all"> {
  const get = (id: string): Handle | undefined => {
    const entry = host.index.get(id);
    return entry && localNodeHandle(entry, host);
  };
  return {
    ids: () => [...host.index.keys()],
    has: (id) => host.index.has(id),
    get,
    require(id) {
      const found = get(id);
      if (found) return found;
      throw new AuraRuntimeError(
        "missing-asset",
        `Aura3D runtime node "${id}" was not found. Suggested fix: add .runtime({ id: "${id}" }) to the model, primitive, group, or label you want to mutate.`
      );
    },
    all: () => [...host.index.values()].map((entry) => localNodeHandle(entry, host))
  };
}
