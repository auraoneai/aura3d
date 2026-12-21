/**
 * monument-type — extruded `text3D` headline that rises out of its baseline (scale-Y + lift eased
 * by `t`) over a soft contact-shadow slab that tightens as the letters land.
 */
import { material, primitives, text3D, type AuraMaterialSpec, type AuraSceneNode } from "@aura3d/engine";
import { clamp01, lerp, monumentRise, monumentTextExtents, v3add, type Vec3 } from "./math.js";
import {
  rigNodeId,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DParamsOf,
  type Explainer3DPlan,
  type RigNodeHandle
} from "./types.js";

/** Maximum headline width in world units (fits a 16:9 medium shot and a 9:16 portrait reframe). */
const MAX_WIDTH = 6;

function monumentMaterial(kind: Explainer3DParamsOf<"monument-type">["material"]): AuraMaterialSpec {
  switch (kind) {
    case "brass":
      return material.pbr({ color: "#c9a227", roughness: 0.28, metallic: 0.92 });
    case "marble":
      return material.pbr({ color: "#ece7dd", roughness: 0.22, metallic: 0.02 });
    case "neon":
      return material.emissive({ color: "#ff4fd8", emissive: "#ff4fd8", emissiveIntensity: 2.2 });
    case "concrete":
    default:
      return material.pbr({ color: "#b9b3a7", roughness: 0.9, metallic: 0.02 });
  }
}

export function planMonumentType(beat: Explainer3DBeat, p: Explainer3DParamsOf<"monument-type">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const text = p.text.toUpperCase();
  const unitWidth = monumentTextExtents(text, 1).width;
  const size = Math.min(1.2, MAX_WIDTH / Math.max(1e-3, unitWidth));
  const { width, height } = monumentTextExtents(text, size);
  const x0 = anchor[0] - width / 2;
  const textId = id("text");
  const shadowId = id("shadow");
  const nodes: AuraSceneNode[] = [
    primitives
      .box({
        name: shadowId,
        size: [width * 1.08, 0.01, p.depth + 0.5],
        position: [anchor[0], anchor[1] + 0.005, anchor[2]],
        material: material.pbr({ color: "#05070c", roughness: 1, metallic: 0, opacity: 0.55 }),
        castShadow: false,
        receiveShadow: true
      })
      .runtime({ id: shadowId })
      .toJSON(),
    text3D(text, { name: textId, size, depth: p.depth, position: [x0, anchor[1], anchor[2]], material: monumentMaterial(p.material), castShadow: true })
      .runtime({ id: textId })
      .toJSON()
  ];
  const ids = [shadowId, textId];
  const riseSec = p.riseSec ?? Math.min(1.2, Math.max(0.3, (beat.endSec - beat.startSec) * 0.35));
  const duration = beat.endSec - beat.startSec;
  const center: Vec3 = v3add(anchor, [0, height * 0.5, 0]);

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
      const textHandle: RigNodeHandle | undefined = app.nodes.get(textId);
      const shadow = app.nodes.get(shadowId);
      return {
        warnings: [],
        update(t) {
          const g = monumentRise(t - beat.startSec, riseSec);
          setRigVisible(textHandle, g > 0.002);
          setRigVisible(shadow, true);
          textHandle?.setScale([1, Math.max(0.002, g), 1]);
          textHandle?.setPosition(x0, anchor[1] - (1 - g) * 0.2 * size, anchor[2]);
          const s = 0.55 + 0.45 * g;
          shadow?.setScale([s, 1, s]);
        },
        suggestedCamera(t) {
          const k = clamp01((t - beat.startSec) / Math.max(0.1, duration));
          const dist = lerp(width * 1.15 + 2.6, width * 1.0 + 2.2, k);
          return { position: v3add(center, [0, -height * 0.15, dist]), target: center, fov: 38 };
        },
        dispose() {
          setRigVisible(textHandle, false);
          setRigVisible(shadow, false);
        }
      };
    }
  };
}
