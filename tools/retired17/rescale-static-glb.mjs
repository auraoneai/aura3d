#!/usr/bin/env node
// Rescale a static (non-skinned) GLB by baking a uniform scale into vertex
// positions and node translations. Used when an AI-generated asset carries a
// wrong native scale (e.g. a 7.1 m rifle) and the truthful fix is correct
// real-world dimensions rather than perpetual runtime compensation.
// Usage: node tools/retired17/rescale-static-glb.mjs in.glb out.glb <scale-factor>
import { createRequire } from 'node:module';
const require = createRequire(new URL('../asset-optimize/package.json', import.meta.url));
const { NodeIO } = await import(require.resolve('@gltf-transform/core'));

const [inFile, outFile, scaleArg] = process.argv.slice(2);
const k = Number(scaleArg);
if (!inFile || !outFile || !Number.isFinite(k) || k <= 0) {
  console.error('usage: rescale-static-glb.mjs in.glb out.glb scale'); process.exit(2);
}
const io = new NodeIO();
const doc = await io.read(inFile);
if (doc.getRoot().listSkins().length > 0) {
  console.error('refusing to rescale a skinned asset with this tool'); process.exit(2);
}
for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    if (!pos) continue;
    const arr = pos.getArray();
    for (let i = 0; i < arr.length; i++) arr[i] *= k;
    pos.setArray(arr);
  }
}
for (const node of doc.getRoot().listNodes()) {
  const t = node.getTranslation();
  node.setTranslation([t[0] * k, t[1] * k, t[2] * k]);
}
await io.write(outFile, doc);
console.log(`rescaled ${inFile} by ${k} -> ${outFile}`);
