// Original two-tone cut crystal. Each facet gets a separate flat normal.
import { Document, NodeIO } from "@gltf-transform/core";
const doc = new Document();
const buffer = doc.createBuffer();
const gem = doc.createMesh("Sun shard");
const ring = Array.from({ length: 6 }, (_, i) => {
  const a = Math.PI * i / 3;
  return [Math.cos(a) * 0.34, 0.08, Math.sin(a) * 0.34];
});
const faces = [[], []];
ring.forEach((p, i) => {
  const q = ring[(i + 1) % ring.length];
  faces[i % 2].push([p, [0, 0.5, 0], q]);
  faces[1 - i % 2].push([q, [0, -0.5, 0], p]);
});
const vectors = data => doc.createAccessor().setType("VEC3").setArray(new Float32Array(data)).setBuffer(buffer);
faces.forEach((triangles, i) => {
  const normals = [];
  for (const [a, b, c] of triangles) {
    const u = b.map((x, j) => x - a[j]), v = c.map((x, j) => x - a[j]);
    const n = [0, 1, 2].map(j => u[(j + 1) % 3] * v[(j + 2) % 3] - u[(j + 2) % 3] * v[(j + 1) % 3]);
    const unit = n.map(x => x / Math.hypot(...n));
    normals.push(...unit, ...unit, ...unit);
  }
  const color = i ? [1, 0.32, 0.018] : [1, 0.76, 0.07];
  const finish = doc.createMaterial(i ? "Amber" : "Honey")
    .setBaseColorFactor([...color, 1]).setMetallicFactor(0.65).setRoughnessFactor(0.19)
    .setEmissiveFactor(color.map(x => x * 0.22));
  gem.addPrimitive(doc.createPrimitive().setAttribute("POSITION", vectors(triangles.flat(2)))
    .setAttribute("NORMAL", vectors(normals)).setMaterial(finish));
});
doc.createScene("Shard").addChild(doc.createNode("Crystal").setMesh(gem));
await new NodeIO().write(process.argv[2], doc);
