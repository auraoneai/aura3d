/**
 * Flatten-time lowering of a world `scatter` node into the `instances.model` nodes that draw it (installed by
 * `lanes/prd10.ts` through `setScatterLowering`). A scatter node comes from `world.scatter(...).node` (rule-driven
 * `options`, re-planned here exactly like the compile handler) or from world kits and `world.place*` (explicit
 * `placements`: one asset with row-major 3x4 matrices). Before this the scatter handler only recorded counts, so a
 * scatter node added to a scene drew nothing.
 *
 * Each asset becomes one `instances.model(asset, { transforms })` node: position, yaw and uniform scale from the plan
 * or matrix, `castShadow` from the scatter's `shadows` option (anything but `"none"` casts), and `wind: true` when the
 * placements opt into wind.
 */
import type { AuraAssetRef, AuraSceneNode, AuraTransformSpec } from "../nodes/types.js";
import { instances } from "../nodes/instances.js";
import { planScatterInstances, scatterInstanceTransform, type AuraScatterNode, type AuraScatterPlacement } from "./scatter.js";
import { resolveTierValue } from "./terrain.js";

/** One `instances.model` transform per 3x4 matrix (`[c 0 s px | 0 k 0 py | -s 0 c pz]`, `c = cos(yaw)·k`). */
export function scatterPlacementTransforms(placement: AuraScatterPlacement): AuraTransformSpec[] {
  const m = placement.matrices;
  const out: AuraTransformSpec[] = [];
  for (let o = 0; o + 12 <= m.length; o += 12) {
    const scaleXZ = Math.hypot(m[o]!, m[o + 2]!);
    const scaleY = m[o + 5]!;
    out.push({
      position: [m[o + 3]!, m[o + 7]!, m[o + 11]!],
      rotation: [0, Math.atan2(m[o + 2]!, m[o]!), 0],
      scale: Math.abs(scaleXZ - scaleY) < 1e-5 ? scaleY : [scaleXZ, scaleY, scaleXZ]
    });
  }
  return out;
}

function castsShadow(node: AuraScatterNode): boolean {
  const shadows = node.options?.shadows;
  if (shadows === undefined) return true;
  return (resolveTierValue(shadows, "high") ?? "near") !== "none";
}

function modelNode(node: AuraScatterNode, asset: AuraAssetRef<"model">, transforms: readonly AuraTransformSpec[], wind: boolean, index: number): AuraSceneNode {
  return instances.model(asset, {
    name: `${node.name ?? node.id}.instances.${index}`,
    transforms,
    castShadow: castsShadow(node),
    receiveShadow: true,
    ...(wind ? { wind: true } : {})
  }).toJSON();
}

/** The `instances.model` nodes that draw `raw` (a scatter node), or `undefined` for any other node. */
export function lowerScatterNode(raw: AuraSceneNode): readonly AuraSceneNode[] | undefined {
  const node = raw as unknown as AuraScatterNode;
  if (node.kind !== "scatter") return undefined;
  if (node.placements) {
    const transforms = scatterPlacementTransforms(node.placements);
    return transforms.length > 0 ? [modelNode(node, node.placements.asset, transforms, node.placements.wind === true, 0)] : [];
  }
  if (!node.options) return [];
  const byAsset = new Map<AuraAssetRef<"model">, { transforms: AuraTransformSpec[]; wind: boolean }>();
  for (const p of planScatterInstances(node.options)) {
    const asset = node.options.layers[p.layerIndex]?.assets[p.assetIndex]?.asset;
    if (!asset) continue;
    let bucket = byAsset.get(asset);
    if (!bucket) {
      bucket = { transforms: [], wind: false };
      byAsset.set(asset, bucket);
    }
    bucket.transforms.push(scatterInstanceTransform(p));
    bucket.wind ||= p.wind;
  }
  return [...byAsset].map(([asset, bucket], index) => modelNode(node, asset, bucket.transforms, bucket.wind, index));
}
