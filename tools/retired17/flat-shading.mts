// Fraction of triangles whose three vertex normals are identical (flat-shaded facets).
// A remeshed derivative far flatter than its source renders as shards.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/flat-shading.mts <glb> [...] → one JSON line each
import { readFileSync } from "node:fs";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";
const io = await makeOptimizeIo();
for (const f of process.argv.slice(2)) {
  const doc = await io.readBinary(new Uint8Array(readFileSync(f)));
  let flat = 0, n = 0; const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const N = prim.getAttribute("NORMAL"), I = prim.getIndices();
    if (!N) continue;
    const count = I ? I.getCount() : prim.getAttribute("POSITION")!.getCount();
    const step = Math.max(1, Math.floor(count / 3 / 20000));
    for (let t = 0; t < count / 3; t += step) {
      const i = (k: number) => (I ? I.getScalar(t * 3 + k) : t * 3 + k);
      N.getElement(i(0), a); N.getElement(i(1), b); N.getElement(i(2), c);
      const same = (x: number[], y: number[]) => Math.abs(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) > 0.9999;
      n += 1; if (same(a, b) && same(b, c)) flat += 1;
    }
  }
  console.log(JSON.stringify({ file: f, flatShadedPct: n ? Number(((100 * flat) / n).toFixed(1)) : null }));
}
