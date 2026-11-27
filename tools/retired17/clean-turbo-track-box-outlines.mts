// Removes the toy "?" item-box OUTLINES from the Turbo Drift Circuit track
// source GLB (Object_96 / mesh Object_94 / Material.070) and nothing else.
//
// Why: Object_96 holds every road edge line, the chequered start line and
// the black outline frames of the 14-box "?" grid on the start straight.
// The box faces (Object_89..93) are hidden at runtime, but their outlines
// share Object_96 with the road lines, so the node cannot be hidden and the
// outlines drew as white wire boxes on the start straight.
//
// How the triangles are identified (geometric, no hand-picked indices):
//   1. Weld Object_96's vertices by position (1e-4 m) and split its
//      triangles into connected components.
//   2. A component is a box outline when ALL hold:
//      - every vertex sits above the road-marking plane (node-local z > 0.06;
//        the road lines and the chequer are flat at z = 0.04),
//      - its bounding box is small (largest side <= 0.4 m; a box is 0.2 m),
//      - it lies wholly inside the start-straight box-grid footprint
//        (node-local x -10.6..-8.9, y 3.9..7.3; world x -10.4..-9.1,
//        z -7.1..-4.1 per src/scene.ts after the node's +90 deg X turn).
//   Raised marks elsewhere on the circuit and every flat line are kept.
//   3. Drop those triangles, compact the primitive, write the GLB; asset
//      extras (title, author, licence, source) are carried unchanged.
//
// Output: <route>/public/aura-assets/showcaseReadableKartCircuit.clean.glb
//         <route>/public/aura-assets/showcaseReadableKartCircuit.clean.provenance.json
// The provenance JSON lists every removed original triangle index, the
// per-component bounds and the parent file's sha256.
// Exit 3 when the removed set is not a whole number of 120-triangle boxes
// or any flat (z = 0.04) triangle would be removed.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/clean-turbo-track-box-outlines.mts [route]
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compactPrimitive } from "../asset-optimize/node_modules/@gltf-transform/functions/dist/index.js";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";

const route = process.argv[2] ?? "apps/showcase-turbo-drift-circuit";
const PARENT = "public/aura-assets/showcaseReadableKartCircuit.5cbb912e.glb";
const OUT = "public/aura-assets/showcaseReadableKartCircuit.clean.glb";
const PROV = "public/aura-assets/showcaseReadableKartCircuit.clean.provenance.json";
const NODE = "Object_96";
const ROAD_PLANE_Z = 0.04;
const RAISED_Z = 0.06;
const MAX_SIDE = 0.4;
const FOOTPRINT = { minX: -10.6, maxX: -8.9, minY: 3.9, maxY: 7.3 };
const TRIS_PER_BOX = 120;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const parentBytes = readFileSync(join(route, PARENT));
const io = await makeOptimizeIo();
const doc = await io.readBinary(new Uint8Array(parentBytes));
const node = doc.getRoot().listNodes().find((n) => n.getName() === NODE);
if (!node?.getMesh()) throw new Error(`${NODE} with a mesh not found in ${PARENT}`);
const mesh = node.getMesh()!;
if (mesh.listPrimitives().length !== 1) throw new Error(`${NODE} expected 1 primitive`);
const prim = mesh.listPrimitives()[0];
const position = prim.getAttribute("POSITION")!;
const indices = prim.getIndices()!;
const triCount = indices.getCount() / 3;
const vertex = (i: number) => position.getElement(i, [0, 0, 0]) as [number, number, number];

// 1. Weld by position and union triangles into components.
const welded: number[] = [];
const ids = new Map<string, number>();
for (let i = 0; i < position.getCount(); i++) {
  const key = vertex(i).map((v) => Math.round(v * 1e4)).join(",");
  if (!ids.has(key)) ids.set(key, ids.size);
  welded.push(ids.get(key)!);
}
const parent = Array.from({ length: ids.size }, (_, i) => i);
const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
for (let t = 0; t < triCount; t++) {
  const a = find(welded[indices.getScalar(3 * t)]);
  parent[find(welded[indices.getScalar(3 * t + 1)])] = a;
  parent[find(welded[indices.getScalar(3 * t + 2)])] = a;
}
interface Component { tris: number[]; min: number[]; max: number[] }
const components = new Map<number, Component>();
for (let t = 0; t < triCount; t++) {
  const root = find(welded[indices.getScalar(3 * t)]);
  let c = components.get(root);
  if (!c) components.set(root, (c = { tris: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
  c.tris.push(t);
  for (let k = 0; k < 3; k++) {
    const v = vertex(indices.getScalar(3 * t + k));
    for (let d = 0; d < 3; d++) {
      c.min[d] = Math.min(c.min[d], v[d]);
      c.max[d] = Math.max(c.max[d], v[d]);
    }
  }
}

// 2. Classify.
const isBoxOutline = (c: Component) =>
  c.min[2] > RAISED_Z &&
  Math.max(...c.max.map((v, d) => v - c.min[d])) <= MAX_SIDE &&
  c.min[0] >= FOOTPRINT.minX && c.max[0] <= FOOTPRINT.maxX &&
  c.min[1] >= FOOTPRINT.minY && c.max[1] <= FOOTPRINT.maxY;
const removedComponents = [...components.values()].filter(isBoxOutline);
const removed = new Set(removedComponents.flatMap((c) => c.tris));
const flatRemoved = [...removed].filter((t) => [0, 1, 2].some((k) => Math.abs(vertex(indices.getScalar(3 * t + k))[2] - ROAD_PLANE_Z) < 1e-3));
const boxes = removedComponents.filter((c) => c.tris.length === 48).length;
if (removed.size === 0 || removed.size % TRIS_PER_BOX !== 0 || removed.size / TRIS_PER_BOX !== boxes || flatRemoved.length > 0) {
  console.error(`refusing: removed=${removed.size} boxes=${boxes} flatRemoved=${flatRemoved.length}`);
  process.exit(3);
}

// 3. Rewrite indices, compact, write.
const kept: number[] = [];
for (let t = 0; t < triCount; t++) if (!removed.has(t)) kept.push(indices.getScalar(3 * t), indices.getScalar(3 * t + 1), indices.getScalar(3 * t + 2));
const array = position.getCount() > 65535 ? new Uint32Array(kept) : new Uint16Array(kept);
indices.setArray(array);
compactPrimitive(prim);
const outBytes = await io.writeBinary(doc);
writeFileSync(join(route, OUT), outBytes);

const bounds = (c: Component) => ({ min: c.min.map((v) => +v.toFixed(3)), max: c.max.map((v) => +v.toFixed(3)), triangles: c.tris.length });
const assetExtras = doc.getRoot().getAsset().extras ?? {};
const provenance = {
  schema: "aura3d.retired17.derived-source/1",
  file: OUT,
  sha256: sha256(outBytes),
  sizeBytes: outBytes.byteLength,
  parent: { file: PARENT, sha256: sha256(parentBytes), sizeBytes: parentBytes.byteLength },
  original: {
    title: "Mario kart circuit",
    author: "Puendiz",
    authorUrl: "https://sketchfab.com/Puendiz",
    license: "CC-BY-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://sketchfab.com/3d-models/mario-kart-circuit-2fc89fcd8c034bc9ba05eac24c9bf537",
    objaverse: "https://huggingface.co/datasets/allenai/objaverse/blob/main/glbs/000-034/2fc89fcd8c034bc9ba05eac24c9bf537.glb",
    glbAssetExtras: assetExtras
  },
  modified: true,
  modification: {
    tool: "tools/retired17/clean-turbo-track-box-outlines.mts",
    summary: `Removed the black outline frames of the start-straight "?" item-box grid (${boxes} boxes, ${removed.size} triangles) from node ${NODE}, mesh ${mesh.getName()}, material ${prim.getMaterial()?.getName()}. Road edge lines, the chequered start line and every other mesh are unchanged.`,
    node: NODE,
    mesh: mesh.getName(),
    material: prim.getMaterial()?.getName(),
    trianglesBefore: triCount,
    trianglesAfter: triCount - removed.size,
    trianglesRemoved: removed.size,
    rule: {
      weldEpsilon: 1e-4,
      raisedAboveLocalZ: RAISED_Z,
      roadMarkingPlaneLocalZ: ROAD_PLANE_Z,
      maxComponentSide: MAX_SIDE,
      footprintNodeLocal: FOOTPRINT,
      footprintWorld: "x -10.4..-9.1, z -7.1..-4.1 (node turned +90 deg about X: world z = -local y)"
    },
    keptRaisedComponentsOutsideFootprint: [...components.values()].filter((c) => !isBoxOutline(c) && c.min[2] > RAISED_Z).length,
    removedComponents: removedComponents.map(bounds),
    removedTriangleIndices: [...removed].sort((a, b) => a - b)
  }
};
writeFileSync(join(route, PROV), `${JSON.stringify(provenance, null, 2)}\n`);
console.log(JSON.stringify({ out: OUT, sha256: provenance.sha256, removed: removed.size, boxes, before: triCount, after: triCount - removed.size, parentSha256: provenance.parent.sha256 }));
