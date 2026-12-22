/**
 * label-leaders — 3D-anchored callouts: an anchor dot, a `lines.line` leader (a unit +Y segment
 * oriented/scaled each frame from anchor to label) and a `labels.billboard`. `side: "auto"` puts
 * each label on the outside of the group's projected centroid using the host camera.
 */
import { labels, lines, material, primitives, type AuraSceneNode } from "@aura3d/engine";
import {
  cameraRight,
  easeOutCubic,
  eulerFromDirection,
  orbitPose,
  projectToNdc,
  resolveLeaderSide,
  v3add,
  v3length,
  v3scale,
  v3sub,
  type Vec3
} from "./math.js";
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

const LEADER_REACH = 0.95;
const LEADER_LIFT = 0.42;
const LABEL_SIZE = EXPLAINER_LABEL_SIZE;
/**
 * Highest NDC y a label's top edge may reach before it flips below its anchor. The top 40% of the
 * frame is the editorial card band (headline/highlighter/counter cards sit at y 12–38%), so 3D
 * callouts stay under it; real 9:16 renders collided there.
 */
const CARD_BAND_NDC = 0.2;
/** Label half-height in NDC y (≈ 32 px box on a 1080/1920 px frame height). */
const LABEL_HALF_H_NDC = 0.035;
/** Widest NDC |x| a label box edge may reach (safe zone x 96/1920 ≈ 72/1080 ≈ 0.9 NDC, with margin). */
const SAFE_SIDE_NDC = 0.86;

/**
 * Half-width of a label box in NDC x. Mirrors the engine label layer's pixel estimate
 * (`text.length * fontSize * 0.58 + 12` at 19 px for EXPLAINER_LABEL_SIZE) over a 1080 px short side.
 */
function labelHalfWidthNdc(text: string, aspect: number): number {
  const shortSidePx = 1080;
  const frameWidthPx = aspect >= 1 ? shortSidePx * aspect : shortSidePx;
  const boxPx = text.length * 19 * 0.58 + 12;
  return boxPx / frameWidthPx;
}
const DRAW_SEC = 0.35;

export function planLabelLeaders(beat: Explainer3DBeat, p: Explainer3DParamsOf<"label-leaders">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const points = p.anchors.map((a) => v3add(anchor, a.worldPos));
  let centroid: Vec3 = [0, 0, 0];
  for (const pt of points) centroid = v3add(centroid, pt);
  centroid = v3scale(centroid, 1 / Math.max(1, points.length));
  const nodes: AuraSceneNode[] = [];
  const ids: string[] = [];
  const labelNodes: Explainer3DLabelNode[] = [];
  const parts = p.anchors.map((a, i) => {
    const wp = points[i]!;
    const side = resolveLeaderSide(a.side, wp, centroid);
    const labelPos = v3add(wp, [side * LEADER_REACH, LEADER_LIFT, 0]);
    const dot = id(`a${i}-dot`);
    const line = id(`a${i}-leader`);
    const lab = id(`a${i}-label`);
    nodes.push(
      primitives
        .sphere({ name: dot, size: [0.07, 0.07, 0.07], position: [...wp], material: material.emissive({ color: "#f8fafc", emissive: "#e0f2fe", emissiveIntensity: 1.6 }), castShadow: false })
        .runtime({ id: dot })
        .toJSON(),
      lines
        .line({ name: line, points: [[0, 0, 0], [0, 1, 0]], position: [...wp], material: material.emissive({ color: "#e0f2fe", emissive: "#e0f2fe", emissiveIntensity: 1.2 }) })
        .runtime({ id: line })
        .toJSON()
    );
    const labelNode = labels.billboard(a.text, { name: lab, position: [...labelPos], size: LABEL_SIZE, leader: false }).runtime({ id: lab }).toJSON();
    nodes.push(labelNode);
    labelNodes.push(labelNode);
    ids.push(dot, line, lab);
    return { dot, line, lab, wp, sideSpec: a.side, text: a.text };
  });
  const duration = beat.endSec - beat.startSec;
  let spread = 1;
  for (const pt of points) spread = Math.max(spread, v3length(v3sub(pt, centroid)) * 2 + LEADER_REACH * 2);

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
      const handles = parts.map((part) => ({
        part,
        dot: app.nodes.get(part.dot) as RigNodeHandle | undefined,
        line: app.nodes.get(part.line) as RigNodeHandle | undefined,
        label: app.nodes.get(part.lab) as RigNodeHandle | undefined
      }));
      return {
        warnings: [],
        update(t, ctx) {
          const tl = t - beat.startSec;
          const right: Vec3 = ctx?.camera ? cameraRight(ctx.camera) : [1, 0, 0];
          handles.forEach(({ part, dot, line, label }, i) => {
            const appear = 0.1 + i * 0.18;
            const k = easeOutCubic((tl - appear) / DRAW_SEC);
            const side = resolveLeaderSide(part.sideSpec, part.wp, centroid, ctx?.camera, ctx?.aspect);
            let lateral = v3add(part.wp, v3scale(right, side * LEADER_REACH));
            let labelPos = v3add(lateral, [0, LEADER_LIFT, 0]);
            if (ctx?.camera) {
              const aspect = ctx.aspect ?? 16 / 9;
              // Keep the label box inside the frame's side safe bands (narrow 9:16 frames clipped
              // outer callouts): flip to the other side of its anchor when it would leave them.
              const ndc = projectToNdc(ctx.camera, aspect, labelPos);
              const halfW = labelHalfWidthNdc(part.text, aspect);
              if (ndc && Math.abs(ndc[0]) + halfW > SAFE_SIDE_NDC) {
                const flipped = v3add(part.wp, v3scale(right, -side * LEADER_REACH));
                const ndcFlipped = projectToNdc(ctx.camera, aspect, v3add(flipped, [0, LEADER_LIFT, 0]));
                if (ndcFlipped && Math.abs(ndcFlipped[0]) < Math.abs(ndc[0])) {
                  lateral = flipped;
                  labelPos = v3add(lateral, [0, LEADER_LIFT, 0]);
                }
              }
              // Keep the label under the editorial card band: drop it below the anchor instead.
              const ndcTop = projectToNdc(ctx.camera, aspect, labelPos);
              if (ndcTop && ndcTop[1] + LABEL_HALF_H_NDC > CARD_BAND_NDC) labelPos = v3add(lateral, [0, -LEADER_LIFT, 0]);
            }
            const dir = v3sub(labelPos, part.wp);
            const len = v3length(dir) * k;
            setRigVisible(dot, tl >= appear);
            setRigVisible(line, k > 0.01);
            setRigVisible(label, k >= 0.6);
            if (line) {
              const e = eulerFromDirection(dir);
              line.setPosition(part.wp[0], part.wp[1], part.wp[2]);
              line.setRotation(e[0], e[1], e[2]);
              line.setScale(Math.max(1e-4, len));
            }
            label?.setPosition(labelPos[0], labelPos[1], labelPos[2]);
          });
        },
        suggestedCamera(t) {
          const k = Math.max(0, Math.min(1, (t - beat.startSec) / Math.max(0.1, duration)));
          return orbitPose(centroid, Math.max(3, spread * 1.6), -8 + 16 * k, 14, 40);
        },
        dispose() {
          for (const nid of ids) setRigVisible(app.nodes.get(nid), false);
        }
      };
    }
  };
}
