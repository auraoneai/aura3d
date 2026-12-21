/**
 * data-columns — engine `charts.dataBars3D` analytics stage with per-column grow easing driven by
 * `t` (the prefab's own wall-clock `bar-height-grow` / `pulse` clips are stripped), cells outside
 * the authored dataset removed (no synthetic filler values), row/column labels via `labels.axisTick`.
 */
import { charts, labels, type AuraSceneNode } from "@aura3d/engine";
import { clamp01, columnGrowProgress, lerp, v3add, type Vec3 } from "./math.js";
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

/** Matches `prefabs.dataBars3D` layout constants. */
const BAR_SPACING = 0.66;

type MutableNode = Record<string, unknown> & { kind: string; name?: string; position?: readonly number[]; scale?: number | readonly number[] };

interface GrowTarget {
  readonly id: string;
  readonly row: number;
  readonly col: number;
  /** Final bar height. */
  readonly height: number;
  /** `bar`: scale/center grow; `riser`: rides the bar top at `height · g + dy`. */
  readonly role: "bar" | "riser";
  readonly base: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly dy: number;
}

const BAR_RE = /^height-colored data bar (\d+)-(\d+)$/;
const RISER_RE = /^(?:bright data bar top cap|attached high value cap outline (?:front|side)) (\d+)-(\d+)$/;
const CELL_RE = /(\d+)-(\d+)$/;

function asVec3(v: number | readonly number[] | undefined, fallback: number): [number, number, number] {
  if (typeof v === "number") return [v, v, v];
  if (Array.isArray(v) && v.length === 3) return [v[0]!, v[1]!, v[2]!];
  return [fallback, fallback, fallback];
}

export function planDataColumns(beat: Explainer3DBeat, p: Explainer3DParamsOf<"data-columns">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const rows = p.dataset.length;
  const cols = p.dataset.reduce((m, r) => Math.max(m, r.length), 0);
  const grid = Math.max(3, Math.min(8, Math.max(rows, cols)));
  const values = p.dataset.flat();
  const lo = Math.min(0, ...values);
  const hi = Math.max(...values);
  const valueRange: [number, number] = [lo, hi > lo ? hi : lo + 1];
  const growSec = p.growSec ?? Math.min(1.6, Math.max(0.4, (beat.endSec - beat.startSec) * 0.6));

  const prefab = charts.dataBars3D({ grid, dataset: p.dataset, theme: p.theme ?? "dark-analytics", selected: false, valueRange }) as readonly AuraSceneNode[];

  const nodes: AuraSceneNode[] = [];
  const ids: string[] = [];
  const labelNodes: Explainer3DLabelNode[] = [];
  const staticIds: string[] = [];
  const bars = new Map<string, number>();
  const grow: GrowTarget[] = [];
  const pending: { node: MutableNode; row: number; col: number }[] = [];

  prefab.forEach((raw, index) => {
    const src = raw as unknown as MutableNode;
    if (src.kind !== "primitive" && src.kind !== "label") return;
    const name = typeof src.name === "string" ? src.name : "";
    const cell = CELL_RE.exec(name);
    // Cells the dataset does not define would show dataBars3D's synthetic filler — drop them.
    if (cell && / data bar | cap outline /.test(` ${name} `)) {
      const r = Number(cell[1]) - 1;
      const c = Number(cell[2]) - 1;
      const v = p.dataset[r]?.[c];
      if (typeof v !== "number" || !Number.isFinite(v)) return;
    }
    const { animation: _animation, interaction: _interaction, ...rest } = src;
    const nid = id(`n${index}`);
    const node: MutableNode = {
      ...rest,
      kind: src.kind,
      ...(src.kind === "label" ? { name: nid } : {}),
      position: v3add(anchor, asVec3(src.position as readonly number[] | undefined, 0)),
      runtime: { id: nid }
    };
    nodes.push(node as unknown as AuraSceneNode);
    ids.push(nid);
    if (src.kind === "label") labelNodes.push({ kind: "label", label: (src.label as Explainer3DLabelNode["label"]) ?? "axis-tick", name: nid, text: String(src.text ?? "") });
    const bar = BAR_RE.exec(name);
    const riser = RISER_RE.exec(name);
    if (bar) {
      const r = Number(bar[1]) - 1;
      const c = Number(bar[2]) - 1;
      const scale = asVec3(src.scale as readonly number[] | undefined, 1);
      bars.set(`${r}-${c}`, scale[1]);
      grow.push({ id: nid, row: r, col: c, height: scale[1], role: "bar", base: node.position as [number, number, number], scale, dy: 0 });
    } else if (riser) {
      pending.push({ node: { ...node, name }, row: Number(riser[1]) - 1, col: Number(riser[2]) - 1 });
    } else {
      staticIds.push(nid);
    }
  });
  for (const { node, row, col } of pending) {
    const h = bars.get(`${row}-${col}`) ?? 0;
    const pos = node.position as readonly number[];
    grow.push({
      id: (node.runtime as { id: string }).id,
      row,
      col,
      height: h,
      role: "riser",
      base: [pos[0]!, pos[1]!, pos[2]!],
      scale: asVec3(node.scale as readonly number[] | undefined, 1),
      dy: pos[1]! - anchor[1] - h
    });
  }

  const halfSpan = ((grid - 1) / 2) * BAR_SPACING;
  (p.colLabels ?? []).forEach((text, c) => {
    const nid = id(`col${c}`);
    const node = labels.axisTick(text, { name: nid, position: [...v3add(anchor, [(c - (grid - 1) / 2) * BAR_SPACING, 0.14, halfSpan + 1.02])], size: EXPLAINER_LABEL_SIZE }).runtime({ id: nid }).toJSON();
    nodes.push(node);
    labelNodes.push(node);
    ids.push(nid);
    staticIds.push(nid);
  });
  (p.rowLabels ?? []).forEach((text, r) => {
    const nid = id(`row${r}`);
    const node = labels.axisTick(text, { name: nid, position: [...v3add(anchor, [-halfSpan - 1.02, 0.14, (r - (grid - 1) / 2) * BAR_SPACING])], size: EXPLAINER_LABEL_SIZE }).runtime({ id: nid }).toJSON();
    nodes.push(node);
    labelNodes.push(node);
    ids.push(nid);
    staticIds.push(nid);
  });

  const duration = beat.endSec - beat.startSec;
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
      const statics = staticIds.map(get);
      const growers = grow.map((g) => ({ g, h: get(g.id) }));
      return {
        warnings: [],
        update(t) {
          const tl = t - beat.startSec;
          for (const h of statics) setRigVisible(h, true);
          for (const { g, h } of growers) {
            if (!h) continue;
            const k = columnGrowProgress(tl, g.col, cols, growSec);
            const height = Math.max(1e-3, g.height * k);
            setRigVisible(h, k > 0.002);
            if (g.role === "bar") {
              h.setScale([g.scale[0], height, g.scale[2]]);
              h.setPosition(g.base[0], anchor[1] + height / 2, g.base[2]);
            } else {
              h.setPosition(g.base[0], anchor[1] + g.height * k + g.dy, g.base[2]);
            }
          }
        },
        suggestedCamera(t) {
          const k = clamp01((t - beat.startSec) / Math.max(0.1, duration));
          const from: Vec3 = [5.6, 4.4, 7.4];
          const target: Vec3 = [0, 1.15, 0];
          const pos: Vec3 = [lerp(from[0], target[0], 0.12 * k), lerp(from[1], target[1], 0.12 * k), lerp(from[2], target[2], 0.12 * k)];
          return { position: v3add(anchor, pos), target: v3add(anchor, target), fov: 36 };
        },
        dispose() {
          for (const nid of ids) setRigVisible(get(nid), false);
        }
      };
    }
  };
}
