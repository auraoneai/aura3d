/**
 * globe-arcs — `world.planet` + `lines.fat` great-circle arcs lifted by `altitude`, drawn on by
 * revealing pre-chunked arc segments as a function of `t`; pins are `labels.billboard` callouts.
 */
import { labels, lines, material, primitives, world, type AuraSceneNode } from "@aura3d/engine";
import {
  arcDrawProgress,
  chunkPolyline,
  clamp01,
  drawOnCount,
  easeInOutCubic,
  greatCircleArc,
  lonLatToUnit,
  orbitPose,
  v3add,
  v3normalize,
  v3scale,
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

const GLOBE_RADIUS = 1.4;
const ARC_CHUNKS = 16;
const ARC_PALETTE = ["#ffd166", "#38bdf8", "#f472b6", "#34d399", "#c084fc", "#fb923c"] as const;

export function planGlobeArcs(beat: Explainer3DBeat, p: Explainer3DParamsOf<"globe-arcs">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const nodes: AuraSceneNode[] = [];
  const ids: string[] = [];
  const labelNodes: Explainer3DLabelNode[] = [];
  const duration = beat.endSec - beat.startSec;

  nodes.push(
    world
      .planet({
        name: id("planet"),
        preset: p.planet,
        position: [...anchor],
        radius: GLOBE_RADIUS,
        atmosphere: "bruneton",
        clouds: p.planet === "earth" ? 0.3 : 0.08,
        cityLights: 0,
        ...(p.planet === "saturn" ? {} : { rings: false as const }),
        sunDirection: [0.78, 0.36, 0.51]
      })
      .runtime({ id: id("planet") })
      .toJSON()
  );
  ids.push(id("planet"));

  const arcChunkIds: string[][] = [];
  const arcEndIds: string[] = [];
  p.arcs.forEach((arc, a) => {
    const color = arc.color ?? ARC_PALETTE[a % ARC_PALETTE.length]!;
    const pts = greatCircleArc(arc.fromLonLat, arc.toLonLat, GLOBE_RADIUS * 1.01, arc.altitude ?? 0.25, 64).map((q) => v3add(anchor, q));
    const chunkIds: string[] = [];
    chunkPolyline(pts, ARC_CHUNKS).forEach((chunk, c) => {
      const cid = id(`arc${a}-c${c}`);
      nodes.push(
        lines
          .fat({
            name: cid,
            points: chunk.map((q) => [...q] as [number, number, number]),
            width: 0.022,
            worldUnits: true,
            cap: "round",
            material: material.emissive({ color, emissive: color, emissiveIntensity: 1.6 })
          })
          .runtime({ id: cid })
          .toJSON()
      );
      chunkIds.push(cid);
      ids.push(cid);
    });
    arcChunkIds.push(chunkIds);
    const endId = id(`arc${a}-end`);
    nodes.push(
      primitives
        .sphere({
          name: endId,
          size: [0.07, 0.07, 0.07],
          position: [...pts[pts.length - 1]!],
          material: material.emissive({ color, emissive: color, emissiveIntensity: 2 }),
          castShadow: false
        })
        .runtime({ id: endId })
        .toJSON()
    );
    arcEndIds.push(endId);
    ids.push(endId);
  });

  const pinIds: { dot: string; label: string }[] = [];
  (p.pins ?? []).forEach((pin, i) => {
    const unit = lonLatToUnit(pin.lonLat[0], pin.lonLat[1]);
    const surface = v3add(anchor, v3scale(unit, GLOBE_RADIUS * 1.01));
    const labelPos = v3add(anchor, v3scale(v3normalize(v3add(unit, [0, 0.18, 0])), GLOBE_RADIUS * 1.32));
    const dot = id(`pin${i}-dot`);
    const lab = id(`pin${i}-label`);
    nodes.push(
      primitives
        .sphere({ name: dot, size: [0.06, 0.06, 0.06], position: [...surface], material: material.emissive({ color: "#f8fafc", emissive: "#f8fafc", emissiveIntensity: 1.8 }), castShadow: false })
        .runtime({ id: dot })
        .toJSON()
    );
    const labelNode = labels
      .billboard(pin.label, { name: lab, position: [...labelPos], anchorWorldPosition: [...surface], leader: true, size: EXPLAINER_LABEL_SIZE })
      .runtime({ id: lab })
      .toJSON();
    nodes.push(labelNode);
    labelNodes.push(labelNode);
    pinIds.push({ dot, label: lab });
    ids.push(dot, lab);
  });

  // Face the centroid of all arc endpoints; orbit by cameraOrbitDeg across the beat.
  let centroid: Vec3 = [0, 0, 0];
  for (const arc of p.arcs) {
    centroid = v3add(centroid, lonLatToUnit(arc.fromLonLat[0], arc.fromLonLat[1]));
    centroid = v3add(centroid, lonLatToUnit(arc.toLonLat[0], arc.toLonLat[1]));
  }
  const c = v3normalize(centroid);
  const baseAz = (Math.atan2(c[0], c[2]) * 180) / Math.PI;
  const baseEl = Math.max(-35, Math.min(45, (Math.asin(Math.max(-1, Math.min(1, c[1]))) * 180) / Math.PI * 0.6 + 10));
  const orbitDeg = p.cameraOrbitDeg ?? 20;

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
      const get = (nid: string): RigNodeHandle | undefined => app.nodes.get(nid);
      const planet = get(id("planet"));
      const chunks = arcChunkIds.map((list) => list.map(get));
      const ends = arcEndIds.map(get);
      const pins = pinIds.map((pin) => ({ dot: get(pin.dot), label: get(pin.label) }));
      return {
        warnings: [],
        update(t) {
          const tl = t - beat.startSec;
          setRigVisible(planet, true);
          chunks.forEach((list, a) => {
            const progress = arcDrawProgress(tl, a, chunks.length, duration);
            const shown = drawOnCount(progress, list.length);
            list.forEach((h, k) => setRigVisible(h, k < shown));
            setRigVisible(ends[a], progress >= 1);
          });
          pins.forEach((pin, i) => {
            const on = tl >= 0.1 + i * 0.15;
            setRigVisible(pin.dot, on);
            setRigVisible(pin.label, on);
          });
        },
        suggestedCamera(t) {
          const k = easeInOutCubic(clamp01((t - beat.startSec) / Math.max(0.1, duration)));
          return orbitPose(anchor, GLOBE_RADIUS * 3.4, baseAz - orbitDeg / 2 + orbitDeg * k, baseEl, 38);
        },
        dispose() {
          for (const nid of ids) setRigVisible(get(nid), false);
        }
      };
    }
  };
}
