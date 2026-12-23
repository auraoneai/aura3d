import type { AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { flattenAuraSceneNodes, flattenNodesWithLineWorldMatrices } from "../compiler/sceneGraph.js";
import { appendToMountedNodes, flattenTaggingMountedRoots } from "../compiler/mountedRoots.js";
import { pathTraceMarkers } from "../pathtrace/state.js";
import { resolveOutlineGroupTargets } from "../nodes/outlineTargets.js";
import { noteSceneSunOwner } from "../sceneMath.lookLowering.js";

/**
 * The scene the compiler and the runtime node registry read: groups flattened, each child linked to its group. A worker
 * app's page mirror uses it too, so both sides resolve a node's parents alike.
 *
 * One top-level node at a time, so the compiled scene can find the children of a mounted group or look by the group's
 * runtime id (`app.nodes.remove`). The concatenation is the same node list as flattening the whole list at once.
 */
export function flattenSceneForRender(scene: AuraSceneSnapshot, qrFlags: QrFlags, hierarchical: boolean): AuraSceneSnapshot {
  // What depends on the whole tree is settled before the nodes are flattened one by one.
  noteSceneSunOwner(scene.nodes);
  return {
    ...scene,
    // The compiler finds each mounted group's children through the flattened array, so the markers keep its spans.
    nodes: appendToMountedNodes(flattenTaggingMountedRoots(resolveOutlineGroupTargets(scene.nodes), hierarchical && qrFlags.on("A3D_QR_CORE")
      ? (nodes, options) => flattenAuraSceneNodes(nodes, qrFlags, options)
      : flattenNodesWithLineWorldMatrices), pathTraceMarkers(scene.nodes)) as AuraSceneNode[]
  };
}
