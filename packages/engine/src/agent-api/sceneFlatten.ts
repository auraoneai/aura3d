// Scene flattening and inherited draw state for the compiler: split from sceneMathCore.ts, which every app loads at startup.
import type { AuraSceneNode, AuraTransformSpec, AuraVec3 } from "./nodes/types.js";
import { LOWERED_LOOK, lowerLookNode } from "./sceneMath.lookLowering.js";
import { assertLegacyPivotHierarchySupported } from "./pivotTreeGuard.js";

export interface SceneGroupSpan {
  readonly group: Extract<AuraSceneNode, { readonly kind: "group" }>;
  readonly ancestors: readonly Extract<AuraSceneNode, { readonly kind: "group" }>[];
  readonly start: number;
  readonly end: number;
}

export interface SceneFlattenOptions {
  readonly onGroupSpan?: (span: SceneGroupSpan) => void;
}

export interface SceneFlattenVisit {
  readonly node: AuraSceneNode;
  readonly children?: readonly SceneFlattenVisit[];
  readonly lowered?: readonly SceneFlattenVisit[];
}

export interface CapturedSceneFlatten {
  readonly nodes: AuraSceneNode[];
  readonly spans: readonly SceneGroupSpan[];
  readonly visits: readonly SceneFlattenVisit[];
}

export function markLookNodeLowered(node: AuraSceneNode): AuraSceneNode {
  return Object.assign({}, node, { [LOWERED_LOOK]: true });
}

type MutableSceneGroupSpan = { -readonly [K in keyof SceneGroupSpan]: SceneGroupSpan[K] };

const inheritedDrawState = Symbol("aura.inheritedDrawState");

type DrawState = Pick<import("@aura3d/rendering").RenderItem, "bundleGroup" | "inheritedClipping">;

export function inheritDrawState(node: AuraSceneNode, ancestors: SceneGroupSpan["ancestors"]): AuraSceneNode {
  if (!ancestors.some((group) => group.clippingGroup || group.bundleGroup)) return node;
  const inheritedClipping = ancestors.flatMap((group) => (group.clippingGroup ? [group.clippingGroup] : []));
  let bundleGroup: DrawState["bundleGroup"];
  for (const group of ancestors) if (group.bundleGroup) bundleGroup = group.bundleGroup;
  return Object.assign({}, node, {
    [inheritedDrawState]: { ...(bundleGroup ? { bundleGroup } : {}), ...(inheritedClipping.length ? { inheritedClipping } : {}) }
  });
}

export function drawStateOf(node: object): DrawState | undefined {
  return (node as { [inheritedDrawState]?: DrawState })[inheritedDrawState];
}

export function scaleToVec3(scale: number | AuraVec3 | undefined): AuraVec3 {
  if (typeof scale === "number") return [scale, scale, scale];
  return scale ?? [1, 1, 1];
}

function composeAuraTransform(parentTransform: AuraTransformSpec, childTransform: AuraTransformSpec): AuraTransformSpec {
  const composed: { position?: AuraVec3; rotation?: AuraVec3; scale?: number | AuraVec3; lookAt?: AuraVec3 } = {};
  if (parentTransform.position || childTransform.position) {
    const p = parentTransform.position ?? ([0, 0, 0] as const), c = childTransform.position ?? ([0, 0, 0] as const);
    composed.position = [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
  }
  if (parentTransform.rotation || childTransform.rotation) {
    const p = parentTransform.rotation ?? ([0, 0, 0] as const), c = childTransform.rotation ?? ([0, 0, 0] as const);
    composed.rotation = [p[0] + c[0], p[1] + c[1], p[2] + c[2]];
  }
  if (parentTransform.scale || childTransform.scale) {
    const p = scaleToVec3(parentTransform.scale), c = scaleToVec3(childTransform.scale);
    composed.scale = [p[0] * c[0], p[1] * c[1], p[2] * c[2]];
  }
  composed.lookAt = childTransform.lookAt ?? parentTransform.lookAt;
  return composed;
}

function applyAuraParentTransform<TNode extends AuraSceneNode>(node: TNode, parentTransform: AuraTransformSpec): TNode {
  if (!(parentTransform.position || parentTransform.rotation || parentTransform.scale || parentTransform.lookAt)) return node;
  if (node.kind === "effect" || node.kind === "environment" || node.kind === "interaction") return node;
  return { ...node, ...composeAuraTransform(parentTransform, node) };
}

export function flattenSceneNodesInternal(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec,
  captureVisits: boolean,
  captureSpans: boolean
): CapturedSceneFlatten {
  const flattened: AuraSceneNode[] = [];
  const spans: MutableSceneGroupSpan[] = [];
  const visit = (
    entries: readonly AuraSceneNode[],
    parent: AuraTransformSpec,
    ancestors: readonly SceneGroupSpan["group"][],
    authored: boolean
  ): readonly SceneFlattenVisit[] => {
    const visits: SceneFlattenVisit[] = [];
    for (const node of entries) {
      const lowered = lowerLookNode(node);
      if (lowered !== undefined) {
        flattened.push(markLookNodeLowered(node));
        const children = visit(lowered, parent, ancestors, false);
        if (captureVisits) visits.push({ node, lowered: children });
        continue;
      }
      if (node.kind === "group") {
        const span: MutableSceneGroupSpan | undefined =
          authored && captureSpans ? { group: node, ancestors: [...ancestors], start: flattened.length, end: flattened.length } : undefined;
        if (span) spans.push(span);
        const children = visit(node.children, composeAuraTransform(parent, node), authored ? [...ancestors, node] : ancestors, authored);
        if (span) span.end = flattened.length;
        if (captureVisits) visits.push({ node, children });
        continue;
      }
      flattened.push(inheritDrawState(applyAuraParentTransform(node, parent), ancestors));
      if (captureVisits) visits.push({ node });
    }
    return visits;
  };
  const visits = visit(nodes, parentTransform, [], true);
  return { nodes: flattened, spans, visits };
}

export function flattenSceneNodes(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec = {},
  options: SceneFlattenOptions = {}
): AuraSceneNode[] {
  assertLegacyPivotHierarchySupported(nodes, parentTransform);
  const result = flattenSceneNodesInternal(nodes, parentTransform, false, options.onGroupSpan !== undefined);
  if (options.onGroupSpan) for (const span of result.spans) options.onGroupSpan(span);
  return result.nodes;
}
