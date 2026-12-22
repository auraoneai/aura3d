/**
 * scale-stack — `count` units laid out as a tower / grid / pile with one instanced draw
 * (`instances.box`, or `instances.model` for a typed unit asset); the revealed count grows with
 * `t`. An optional typed reference model stands beside the stack for scale.
 */
import { instances, labels, material, model, type AuraSceneNode } from "@aura3d/engine";
import { modelAssetBounds, requireModelAsset } from "./cutaway.js";
import { clamp01, composeMatrixInto, hashStringSeed, layoutBounds, orbitPose, revealCount, stackLayout, v3add, type Vec3 } from "./math.js";
import {
  EXPLAINER_LABEL_SIZE,
  rigNodeId,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DLabelNode,
  type Explainer3DParamsOf,
  type Explainer3DPlan,
  type RigNodeHandle
} from "./types.js";

export function planScaleStack(beat: Explainer3DBeat, p: Explainer3DParamsOf<"scale-stack">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const seed = beat.seed ?? hashStringSeed(beat.id);
  const unit: Vec3 = [p.unitSize[0], p.unitSize[1], p.unitSize[2]];
  const layout = stackLayout(p.count, unit, p.layout, seed);
  const box = layoutBounds(layout, unit);
  const transforms = layout.map((pos) => ({ position: [pos[0], pos[1], pos[2]] as [number, number, number] }));
  const stackId = id("stack");
  const nodes: AuraSceneNode[] = [];
  const ids: string[] = [stackId];
  if (p.unitAssetKey) {
    nodes.push(instances.model(requireModelAsset(p.unitAssetKey), { name: stackId, transforms, position: [...anchor] }).runtime({ id: stackId }).toJSON());
  } else {
    nodes.push(
      instances
        .box({ name: stackId, size: [...unit], transforms, position: [...anchor], material: material.pbr({ color: "#e3a948", roughness: 0.55, metallic: 0.12 }) })
        .runtime({ id: stackId })
        .toJSON()
    );
  }
  let refMax: Vec3 = box.max;
  let refMin: Vec3 = box.min;
  if (p.referenceAssetKey) {
    const rb = modelAssetBounds(p.referenceAssetKey);
    const refId = id("reference");
    const x = box.max[0] + 0.8 + rb[0] / 2;
    nodes.push(model(requireModelAsset(p.referenceAssetKey), { name: refId, position: [...v3add(anchor, [x, 0, 0])] }).runtime({ id: refId }).toJSON());
    ids.push(refId);
    refMax = [x + rb[0] / 2, Math.max(box.max[1], rb[1]), Math.max(box.max[2], rb[2] / 2)];
    refMin = [box.min[0], 0, Math.min(box.min[2], -rb[2] / 2)];
  }
  const countLabelId = id("count");
  const countLabel = labels
    .billboard(`${p.count.toLocaleString("en-US")} ×`, { name: countLabelId, position: [...v3add(anchor, [0, box.max[1] + 0.35, 0])], size: EXPLAINER_LABEL_SIZE })
    .runtime({ id: countLabelId })
    .toJSON();
  nodes.push(countLabel);
  ids.push(countLabelId);
  const labelNodes: Explainer3DLabelNode[] = [countLabel];
  const matrices = new Float32Array(layout.length * 16);
  layout.forEach((pos, i) => composeMatrixInto(matrices, i * 16, pos, [0, 0, 0, 1]));
  const duration = beat.endSec - beat.startSec;
  const center: Vec3 = v3add(anchor, [(refMin[0] + refMax[0]) / 2, (refMax[1] - refMin[1]) * 0.45, (refMin[2] + refMax[2]) / 2]);
  const extent = Math.max(refMax[0] - refMin[0], refMax[1] - refMin[1], refMax[2] - refMin[2]);

  return {
    beatId: beat.id,
    kind: beat.kind,
    startSec: beat.startSec,
    endSec: beat.endSec,
    nodes,
    ids,
    labels: labelNodes,
    warnings: [],
    bind(app) {
      const stack: RigNodeHandle | undefined = app.nodes.get(stackId);
      const reference = p.referenceAssetKey ? app.nodes.get(id("reference")) : undefined;
      const label = app.nodes.get(countLabelId);
      const warnings: string[] = [];
      if (stack && !stack.setInstanceMatrices && !stack.setInstances) warnings.push(`scale-stack ${beat.id}: instance writes unsupported on this node; showing the full stack`);
      let lastShown = -1;
      return {
        warnings,
        update(t) {
          const n = revealCount(t - beat.startSec, duration, layout.length);
          setRigVisible(stack, n > 0);
          setRigVisible(reference, true);
          if (stack && n > 0 && n !== lastShown) {
            if (stack.setInstanceMatrices) stack.setInstanceMatrices(matrices, n);
            else if (stack.setInstances) stack.setInstances(transforms.slice(0, n));
            lastShown = n;
          }
          const top = n > 0 ? layout[n - 1]![1] + unit[1] / 2 : 0;
          label?.setPosition(anchor[0], anchor[1] + top + 0.35, anchor[2]);
          setRigVisible(label, n >= layout.length);
        },
        suggestedCamera(t) {
          const k = clamp01((t - beat.startSec) / Math.max(0.1, duration));
          return orbitPose(center, Math.max(3.5, extent * 1.7 + 1.5) * (1 - 0.1 * k), 32 - 10 * k, 20, 40);
        },
        dispose() {
          for (const nid of ids) setRigVisible(app.nodes.get(nid), false);
        }
      };
    }
  };
}
