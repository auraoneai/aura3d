/**
 * cutaway — a typed model inside a `group({ clippingGroup })` whose `clipping.clippingGroup` plane
 * offset is eased from `fromOffset` to `toOffset` by `t` (a uniform edit, no shader variant swap);
 * the section is marked by a translucent `capColor` disc riding the plane.
 */
import { clipping, group, material, model, primitives, type AuraAssetRef, type AuraSceneNode } from "@aura3d/engine";
import { assets } from "../aura-assets.js";
import { cutawayOffset, cutawayPlane, eulerFromDirection, v3add, v3normalize, v3scale, v3sub, type Vec3 } from "./math.js";
import {
  rigNodeId,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DParamsOf,
  type Explainer3DPlan,
  type RigNodeHandle
} from "./types.js";

/** Typed model ref for `key` from `src/aura-assets.ts`, or a clear admission error. */
export function requireModelAsset(key: string): AuraAssetRef<"model"> {
  const ref = (assets as unknown as Record<string, AuraAssetRef<"model"> | undefined>)[key];
  if (!ref) throw new Error(`explainer3d: asset "${key}" is not in src/aura-assets.ts — run: npx @aura3d/cli@latest assets resolve "<object>" --name ${key}`);
  return ref;
}

/** Native bounds `[w, h, d]` recorded for a typed asset (falls back to a unit cube). */
export function modelAssetBounds(key: string): Vec3 {
  const ref = (assets as unknown as Record<string, { readonly bounds?: readonly number[] } | undefined>)[key];
  const b = ref?.bounds;
  return Array.isArray(b) && b.length === 3 && b.every((v) => Number.isFinite(v) && v > 0) ? [b[0]!, b[1]!, b[2]!] : [1, 1, 1];
}

const CUT_MODEL_SIZE = 2;

export function planCutaway(beat: Explainer3DBeat, p: Explainer3DParamsOf<"cutaway">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const n = v3normalize(p.plane.normal);
  const capColor = p.capColor ?? "#ff5a36";
  const clip = clipping.clippingGroup({ planes: [cutawayPlane(n, anchor, p.plane.fromOffset)], space: "world", clipShadows: true });
  const groupId = id("group");
  const capId = id("cap");
  const nodes: AuraSceneNode[] = [
    group(groupId, [model(requireModelAsset(p.assetKey), { name: id("model"), targetMaxDimension: CUT_MODEL_SIZE })], { position: [...anchor], clippingGroup: clip })
      .runtime({ id: groupId })
      .toJSON(),
    primitives
      .cylinder({
        name: capId,
        size: [CUT_MODEL_SIZE * 1.1, 0.008, CUT_MODEL_SIZE * 1.1],
        position: [...v3sub(anchor, v3scale(n, p.plane.fromOffset))],
        rotation: [...eulerFromDirection(n)],
        material: material.emissive({ color: capColor, emissive: capColor, emissiveIntensity: 0.6, opacity: 0.45 }),
        castShadow: false
      })
      .runtime({ id: capId })
      .toJSON()
  ];
  const ids = [groupId, capId];
  const duration = beat.endSec - beat.startSec;
  // View the exposed section from the removed side (−normal), lifted and slightly off-axis.
  const viewDir = v3normalize(v3add(v3scale(n, -1), [0.3, 0.35, 0.3]));

  return {
    beatId: beat.id,
    kind: beat.kind,
    startSec: beat.startSec,
    endSec: beat.endSec,
    nodes,
    ids,
    labels: [],
    warnings: [],
    bind(app) {
      const groupHandle: RigNodeHandle | undefined = app.nodes.get(groupId);
      const cap = app.nodes.get(capId);
      let lastOffset = Number.NaN;
      return {
        warnings: [],
        update(t) {
          const offset = cutawayOffset(t - beat.startSec, duration, p.plane.fromOffset, p.plane.toOffset);
          setRigVisible(groupHandle, true);
          setRigVisible(cap, true);
          if (offset !== lastOffset && !clip.disposed) {
            clip.update({ planes: [cutawayPlane(n, anchor, offset)] });
            lastOffset = offset;
          }
          const c = v3sub(anchor, v3scale(n, offset));
          cap?.setPosition(c[0], c[1], c[2]);
        },
        suggestedCamera() {
          return { position: v3add(anchor, v3scale(viewDir, 4.2)), target: anchor, fov: 40 };
        },
        dispose() {
          setRigVisible(groupHandle, false);
          setRigVisible(cap, false);
          clip.dispose();
        }
      };
    }
  };
}
