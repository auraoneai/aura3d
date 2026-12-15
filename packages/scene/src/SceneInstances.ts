import { multiplyMat4, type Mat4 } from "./MathTypes.js";
import { InstancedMesh, Mesh } from "./Object3D.js";
import { refreshWorldMatrix } from "./SceneGraphOps.js";
import type { SceneNode } from "./SceneNode.js";

/** Depth-first preorder including the root. Hidden nodes prune their whole subtree in visible mode. */
export function* iterateNodes(root: SceneNode, visibleOnly = false): IterableIterator<SceneNode> {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (visibleOnly && !node.visible) continue;
    yield node;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
}

export function* iterateAncestors(node: SceneNode): IterableIterator<SceneNode> {
  for (let parent = node.parent; parent; parent = parent.parent) yield parent;
}

export interface SceneInstanceStreams {
  readonly transforms: Float32Array;
  readonly colors?: Float32Array;
  readonly sourceIds: readonly (string | number)[];
}

/** Copy all instance streams together. order[destination] is the original instance slot. */
export function permuteInstances(streams: SceneInstanceStreams, order: readonly number[]): SceneInstanceStreams {
  const count = order.length;
  if (streams.transforms.length !== count * 16 || streams.sourceIds.length !== count ||
      (streams.colors && streams.colors.length !== count * 4)) throw new RangeError("Mismatched instance stream lengths");
  const seen = new Uint8Array(count);
  const transforms = new Float32Array(count * 16);
  const colors = streams.colors && new Float32Array(count * 4);
  const sourceIds: (string | number)[] = [];
  for (let dst = 0; dst < count; dst++) {
    const src = order[dst]!;
    if (!Number.isInteger(src) || src < 0 || src >= count || seen[src]) throw new RangeError("Invalid instance permutation");
    seen[src] = 1;
    transforms.set(streams.transforms.subarray(src * 16, src * 16 + 16), dst * 16);
    if (colors) colors.set(streams.colors!.subarray(src * 4, src * 4 + 4), dst * 4);
    sourceIds.push(streams.sourceIds[src]!);
  }
  return { transforms, colors, sourceIds };
}

/** Detached world-space meshes. Each colored draw retains a single RGBA instance and an identity transform. */
export function expandInstances(mesh: InstancedMesh, options: {
  readonly order?: readonly number[];
  readonly sourceIds?: readonly (string | number)[];
} = {}): Mesh[] {
  const transforms = mesh.instanceTransforms;
  if (!transforms || !mesh.renderable) return [];
  const slots = Array.from({ length: transforms.length / 16 }, (_, i) => i);
  const streams = permuteInstances({ transforms, colors: mesh.instanceColors, sourceIds: options.sourceIds ?? slots }, options.order ?? slots);
  const world = refreshWorldMatrix(mesh);
  const visible = mesh.visible && !Array.from(iterateAncestors(mesh)).some(parent => !parent.visible);
  return streams.sourceIds.map((sourceId, index) => {
    const instance = Array.from(streams.transforms.subarray(index * 16, index * 16 + 16)) as Mat4;
    const child = new Mesh({
      name: `${mesh.name}[${sourceId}]`, visible, layerMask: mesh.layerMask, renderOrder: mesh.renderOrder,
      userData: { ...mesh.userData, sourceId },
      renderable: {
        ...mesh.renderable!,
        instanceTransforms: streams.colors ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : undefined,
        instanceColors: streams.colors?.slice(index * 4, index * 4 + 4)
      }
    });
    child.setLocalMatrix(multiplyMat4(world, instance), { decompose: false });
    child.updateWorldTransform();
    return child;
  });
}
