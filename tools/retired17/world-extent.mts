// World-space size of a GLB as the runtime sees it, quantization-aware:
//   non-skinned: scene-reachable node world scale × normalized POSITION extent
//   skinned:     KHR_mesh_quantization moves the dequant scale into inverseBindMatrices,
//                so the factor is the IBM column scale (joint world ≈ inverse source IBM).
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/world-extent.mts <glb> [...] → one JSON line each
import { readFileSync } from "node:fs";
import type { Node } from "@gltf-transform/core";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";

const io = await makeOptimizeIo();
const colScale = (m: ArrayLike<number>) => [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];

for (const file of process.argv.slice(2)) {
  const doc = await io.readBinary(new Uint8Array(readFileSync(file)));
  const reachable = new Set<Node>();
  const visit = (n: Node) => { reachable.add(n); n.listChildren().forEach(visit); };
  for (const s of doc.getRoot().listScenes()) s.listChildren().forEach(visit);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let skinned = false;
  for (const node of reachable) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    let factor: number[];
    if (skin && skin.getInverseBindMatrices()) {
      skinned = true;
      const m: number[] = [];
      skin.getInverseBindMatrices()!.getElement(0, m);
      factor = colScale(m);
    } else {
      factor = colScale(node.getWorldMatrix());
    }
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute("POSITION");
      if (!pos) continue;
      const mn = pos.getMinNormalized([]), mx = pos.getMaxNormalized([]);
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], mn[k] * factor[k]);
        hi[k] = Math.max(hi[k], mx[k] * factor[k]);
      }
    }
  }
  const size = hi.map((v, k) => Number((v - lo[k]).toFixed(4)));
  console.log(JSON.stringify({ file, skinned, size, maxDim: Math.max(...size) }));
}
