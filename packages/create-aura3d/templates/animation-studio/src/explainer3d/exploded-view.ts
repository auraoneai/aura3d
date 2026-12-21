/**
 * exploded-view — a typed model whose named glTF parts (`handle.part(name)`) slide apart along
 * `axis` in `partOrder`, staggered and eased by `t`; part callouts are `labels.billboard` nodes
 * that ride their part.
 */
import { labels, model, type AuraSceneNode } from "@aura3d/engine";
import { modelAssetBounds, requireModelAsset } from "./cutaway.js";
import { explodedOffsets, explodeProgress, orbitPose, v3add, v3normalize, v3scale, type Vec3 } from "./math.js";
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

export function planExplodedView(beat: Explainer3DBeat, p: Explainer3DParamsOf<"exploded-view">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const parts = p.partOrder && p.partOrder.length > 0 ? [...p.partOrder] : [...new Set((p.labels ?? []).map((l) => l.part))];
  const axis = v3normalize(p.axis);
  const offsets = explodedOffsets(parts.length, axis, p.maxSpread);
  const bounds = modelAssetBounds(p.assetKey);
  const size = Math.max(bounds[0], bounds[1], bounds[2]);
  const modelId = id("model");
  const nodes: AuraSceneNode[] = [
    model(requireModelAsset(p.assetKey), { name: modelId, position: [...anchor] }).runtime({ id: modelId }).toJSON()
  ];
  const ids = [modelId];
  const labelNodes: Explainer3DLabelNode[] = [];
  const labelFor = new Map<string, string>();
  (p.labels ?? []).forEach((l, i) => {
    const nid = id(`label${i}`);
    const k = parts.indexOf(l.part);
    const pos = v3add(v3add(anchor, k >= 0 ? offsets[k]! : [0, 0, 0]), [0, size * 0.35, 0]);
    const node = labels.billboard(l.label, { name: nid, position: [...pos], size: EXPLAINER_LABEL_SIZE, leader: true, anchorWorldPosition: [...v3add(anchor, k >= 0 ? offsets[k]! : [0, 0, 0])] }).runtime({ id: nid }).toJSON();
    nodes.push(node);
    labelNodes.push(node);
    ids.push(nid);
    labelFor.set(l.part, nid);
  });
  const duration = beat.endSec - beat.startSec;
  const span = size + p.maxSpread * 2;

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
      const modelHandle: RigNodeHandle | undefined = app.nodes.get(modelId);
      const warnings: string[] = [];
      const resolved = new Map<string, { readonly handle: RigNodeHandle; readonly base: Vec3; readonly world: Vec3 }>();
      const missing = new Set<string>();
      const resolve = (name: string): { readonly handle: RigNodeHandle; readonly base: Vec3; readonly world: Vec3 } | undefined => {
        const hit = resolved.get(name);
        if (hit) return hit;
        const handle = modelHandle?.part?.(name);
        if (!handle) return undefined;
        const base: Vec3 = handle.position ? [handle.position[0], handle.position[1], handle.position[2]] : [0, 0, 0];
        const w = handle.getWorldPosition?.();
        const world: Vec3 = w ? [w[0], w[1], w[2]] : v3add(anchor, base);
        const entry = { handle, base, world };
        resolved.set(name, entry);
        missing.delete(name);
        return entry;
      };
      const labelHandles = new Map([...labelFor].map(([part, nid]) => [part, app.nodes.get(nid)] as const));
      return {
        warnings,
        update(t) {
          const tl = t - beat.startSec;
          setRigVisible(modelHandle, true);
          parts.forEach((name, i) => {
            const k = explodeProgress(tl, i, parts.length, duration);
            const off = v3scale(offsets[i]!, k);
            const entry = resolve(name);
            if (entry) {
              entry.handle.setPosition(entry.base[0] + off[0], entry.base[1] + off[1], entry.base[2] + off[2]);
            } else if (modelHandle && !missing.has(name) && tl > 0.5) {
              // The model is mounted but has no node by this name (or its part graph is not exposed yet).
              missing.add(name);
              if (!warnings.some((w) => w.includes(`"${name}"`))) warnings.push(`exploded-view ${beat.id}: part "${name}" not found on ${p.assetKey}`);
            }
            const lh = labelHandles.get(name);
            if (lh) {
              const origin = entry ? entry.world : anchor;
              const pos = v3add(v3add(origin, off), [0, size * 0.35, 0]);
              lh.setPosition(pos[0], pos[1], pos[2]);
              setRigVisible(lh, k > 0.35);
            }
          });
        },
        suggestedCamera(t) {
          const k = Math.max(0, Math.min(1, (t - beat.startSec) / Math.max(0.1, duration)));
          // Look across the explode axis (horizontal perpendicular) so parts separate in screen space.
          const horizontal = Math.hypot(axis[0], axis[2]);
          const az = horizontal < 0.2 ? 30 : (Math.atan2(-axis[2], axis[0]) * 180) / Math.PI;
          return orbitPose(anchor, Math.max(3, span * 1.5), az + 12 * k, 18, 40);
        },
        dispose() {
          for (const entry of resolved.values()) entry.handle.setPosition(entry.base[0], entry.base[1], entry.base[2]);
          for (const nid of ids) setRigVisible(app.nodes.get(nid), false);
        }
      };
    }
  };
}
