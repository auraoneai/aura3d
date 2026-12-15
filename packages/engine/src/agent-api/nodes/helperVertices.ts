import type { LiveRenderItem, LiveVertexAttribute } from "../../contracts/liveLines.js";
import type { AuraVec3 } from "./types.js";

function attributeIndex(attr: LiveVertexAttribute, vertex: number, instance: number): number {
  return attr.meshPerAttribute ? Math.floor(instance / attr.meshPerAttribute) : vertex;
}

/** Model times instance, with column-major matrices as submitted to the draw. */
function transformOf(item: LiveRenderItem, instance: number): number[] | undefined {
  const m = item.modelMatrix, t = item.instanceTransforms;
  if (!t) return m && Array.from(m);
  const offset = instance * 16;
  return Array.from({ length: 16 }, (_, i) => {
    if (!m) return t[offset + i]!;
    const row = i % 4, col = offset + i - row;
    return m[row]! * t[col]! + m[row+4]! * t[col+1]! + m[row+8]! * t[col+2]! + m[row+12]! * t[col+3]!;
  });
}

/** Sample the draw's morph deltas before applying its joint palette, in mesh space. */
export function visitHelperVertices(item: LiveRenderItem, withNormals: boolean,
  visit: (positions: AuraVec3[], normals: AuraVec3[], transform: number[] | undefined) => void): boolean {
  const geometry = item.geometry;
  const position = geometry.getAttribute?.("position");
  const normal = withNormals ? geometry.getAttribute?.("normal") : undefined;
  if (!position || (withNormals && !normal)) return false;
  const palette = item.skinning;
  const influences: [LiveVertexAttribute, LiveVertexAttribute][] = [];
  if (palette) for (const suffix of palette.extraInfluences ? ["", "1"] : [""]) {
    const joints = geometry.getAttribute?.("joints" + suffix);
    const weights = geometry.getAttribute?.("weights" + suffix);
    if (joints && weights) influences.push([joints, weights]);
  }
  const count = item.instanceTransforms ? Math.min(item.instanceCount ?? Infinity, Math.floor(item.instanceTransforms.length / 16))
    : item.instanceCount ?? 1;
  const indices = geometry.indexBuffer?.data;
  const first = geometry.drawRange?.start ?? 0;
  const end = Math.min(indices?.length ?? position.count, first + (geometry.drawRange?.count ?? Infinity));
  const seen = indices ? new Set<number>() : undefined;
  for (let instance = 0; instance < count; instance++) {
    const positions: AuraVec3[] = [], normals: AuraVec3[] = [];
    seen?.clear();
    const sample = (attr: LiveVertexAttribute, vertex: number, field: "positions" | "normals"): AuraVec3 => {
      const k = attributeIndex(attr, vertex, instance);
      let x = attr.getX(k), y = attr.getY(k), z = attr.getZ(k);
      for (let j = 0; j < (item.morphWeights?.length ?? 0); ++j) {
        const weight = item.morphWeights![j]!;
        const delta = item.morphTargets?.[j]?.[field]?.[vertex];
        if (weight && delta) { x += weight * delta[0]; y += weight * delta[1]; z += weight * delta[2]; }
      }
      if (!palette || !influences.length) return [x,y,z];
      const m = palette.matrices, w = field === "positions" ? 1 : 0;
      let a = 0, b = 0, c = 0, total = 0;
      for (const [joints, weights] of influences) {
        const ji = attributeIndex(joints, vertex, instance), wi = attributeIndex(weights, vertex, instance);
        for (let slot = 0; slot < 4; ++slot) {
          const weight = weights.getComponent?.(wi, slot);
          if (!weight) continue;
          const o = Math.max(0, Math.min(palette.jointCount - 1, Math.trunc(joints.getComponent!(ji, slot)))) * 16;
          a += weight * (m[o]! * x + m[o+4]! * y + m[o+8]! * z + m[o+12]! * w);
          b += weight * (m[o+1]! * x + m[o+5]! * y + m[o+9]! * z + m[o+13]! * w);
          c += weight * (m[o+2]! * x + m[o+6]! * y + m[o+10]! * z + m[o+14]! * w);
          total += weight;
        }
      }
      return total > 0.0001 ? [a,b,c] : [x,y,z];
    };
    for (let i = first; i < end; ++i) {
      const vertex = indices?.[i] ?? i;
      if (seen?.has(vertex)) continue;
      seen?.add(vertex);
      positions.push(sample(position, vertex, "positions"));
      if (normal) normals.push(sample(normal, vertex, "normals"));
    }
    visit(positions, normals, transformOf(item, instance));
  }
  return true;
}
