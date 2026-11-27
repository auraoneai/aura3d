// Geometry sanity for one or more GLBs: triangles, sliver %, normal sanity, UV coverage.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/geom-sanity.mts <glb> [...]
import { readFileSync } from "node:fs";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";
import { sliverRatio } from "../asset-optimize/steps/remesh.js";

const io = await makeOptimizeIo();
for (const file of process.argv.slice(2)) {
  const doc = await io.readBinary(new Uint8Array(readFileSync(file)));
  let tris = 0, flippedVsFace = 0, badNormals = 0, normalSamples = 0, prims = 0, uv = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      prims += 1;
      const posA = prim.getAttribute("POSITION");
      const nA = prim.getAttribute("NORMAL");
      if (prim.getAttribute("TEXCOORD_0")) uv += 1;
      const idx = prim.getIndices();
      const count = idx ? idx.getCount() : posA!.getCount();
      tris += count / 3;
      if (!posA || !nA) continue;
      const p = [0, 0, 0], q = [0, 0, 0], r = [0, 0, 0], n = [0, 0, 0];
      const step = Math.max(1, Math.floor(count / 3 / 4000));
      for (let t = 0; t < count / 3; t += step) {
        const i0 = idx ? idx.getScalar(t * 3) : t * 3, i1 = idx ? idx.getScalar(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getScalar(t * 3 + 2) : t * 3 + 2;
        posA.getElement(i0, p); posA.getElement(i1, q); posA.getElement(i2, r);
        const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
        const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
        const fl = Math.hypot(fx, fy, fz) || 1;
        let dot = 0;
        for (const i of [i0, i1, i2]) {
          nA.getElement(i, n);
          const nl = Math.hypot(n[0], n[1], n[2]);
          if (!Number.isFinite(nl) || Math.abs(nl - 1) > 0.05) badNormals += 1;
          dot += (n[0] * fx + n[1] * fy + n[2] * fz) / fl / (nl || 1);
        }
        normalSamples += 1;
        if (dot / 3 < 0) flippedVsFace += 1;
      }
    }
  }
  console.log(JSON.stringify({
    file, triangles: tris, primitives: prims, primitivesWithUv: uv,
    sliverPct: Number((sliverRatio(doc) * 100).toFixed(2)),
    normalsOpposingFacePct: normalSamples ? Number(((flippedVsFace / normalSamples) * 100).toFixed(1)) : null,
    nonUnitNormalSamples: badNormals,
  }));
}
