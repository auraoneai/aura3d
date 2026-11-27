// Label-aware wheel cut for turbo cars (PRD §2.5.4 / M20).
// Input: <car>.materials.glb (primitives per material: paint/alloy/rubber/trim) and
// <car>.materials.json `.wheels[]` (center, axis, treadRadius, halfWidth) from turbo-materials.
// Per wheel, faces of the RUBBER and ALLOY primitives whose centroid lies inside the
// wheel cylinder (radius × R_PAD, ±halfWidth × W_PAD along the axis) are assigned to
// that wheel. Outputs:
//   <out>/<car>Body.glb   — the car with every wheel's faces removed (paint/trim untouched)
//   <out>/<car>Wheel.glb  — ONE wheel (id given by --wheel, default frontLeft), recentred
//                           at its hub and rotated so its spin axis is +X
//   <out>/<car>.cut.json  — per-wheel face counts, leftover rubber/alloy outside every
//                           cylinder, open-boundary edges introduced on the body
// Exit 3 when any wheel captures < MIN_FACES faces or leftover rubber > LEFTOVER_MAX.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/cut-wheels-labelled.mts <route> <car> <outDir> [--wheel frontLeft]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Document, Primitive } from "@gltf-transform/core";
import { compactPrimitive, prune } from "../asset-optimize/node_modules/@gltf-transform/functions/dist/index.js";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";
import { ensureFiniteTangents } from "./glb-tangents.mjs";

const R_PAD = 1.1, W_PAD = 1.25, MIN_FACES = 500, LEFTOVER_MAX = 0.05;
const [route, car, outDir] = process.argv.slice(2);
const wi = process.argv.indexOf("--wheel");
const wheelId = wi >= 0 ? process.argv[wi + 1] : "frontLeft";
const spec = JSON.parse(readFileSync(join(route, "assets/idol", `${car}.materials.json`), "utf8"));
const srcPath = join(route, "assets/idol", `${car}.materials.glb`);
const io = await makeOptimizeIo();
type V3 = [number, number, number];
const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

const kindOf = (prim: Primitive) => {
  const n = (prim.getMaterial()?.getName() ?? "").toLowerCase();
  return /tyre|rubber/.test(n) ? "rubber" : /wheel|alloy/.test(n) ? "alloy" : /paint/.test(n) ? "paint" : "trim";
};

function classify(doc: Document) {
  // per primitive: Int8Array of wheel index per face (-1 = body)
  const out = new Map<Primitive, Int16Array>();
  const stats = spec.wheels.map((w: any) => ({ id: w.id, rubber: 0, alloy: 0 }));
  let leftover = { rubber: 0, alloy: 0, rubberTotal: 0, alloyTotal: 0 };
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const kind = kindOf(prim);
    const idx = prim.getIndices()!; const pos = prim.getAttribute("POSITION")!;
    const faces = idx.getCount() / 3;
    const owner = new Int16Array(faces).fill(-1);
    if (kind === "rubber" || kind === "alloy") {
      const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
      for (let f = 0; f < faces; f++) {
        pos.getElement(idx.getScalar(f * 3), a); pos.getElement(idx.getScalar(f * 3 + 1), b); pos.getElement(idx.getScalar(f * 3 + 2), c);
        const p = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
        for (let w = 0; w < spec.wheels.length; w++) {
          const W = spec.wheels[w]; const ax = norm(W.axis);
          const d = [p[0] - W.center[0], p[1] - W.center[1], p[2] - W.center[2]];
          const along = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
          if (Math.abs(along) > W.halfWidth * W_PAD) continue;
          const rad = Math.hypot(d[0] - ax[0] * along, d[1] - ax[1] * along, d[2] - ax[2] * along);
          if (rad <= W.treadRadius * R_PAD) { owner[f] = w; stats[w][kind] += 1; break; }
        }
        leftover[`${kind}Total`] += 1;
        if (owner[f] < 0) leftover[kind] += 1;
      }
    }
    out.set(prim, owner);
  }
  return { owner: out, stats, leftover };
}

function keepFaces(prim: Primitive, keep: (f: number) => boolean) {
  const idx = prim.getIndices()!; const src = idx.getArray()!;
  const kept: number[] = [];
  for (let f = 0; f < src.length / 3; f++) if (keep(f)) kept.push(src[f * 3], src[f * 3 + 1], src[f * 3 + 2]);
  const Ctor = (src as any).constructor;
  idx.setArray(new Ctor(kept));
  if (kept.length) compactPrimitive(prim); // drop vertices no face references (extent, bytes)
  return kept.length / 3;
}

function boundaryEdges(doc: Document) {
  let open = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute("POSITION")!; const idx = prim.getIndices()!;
    // weld by position so UV seams don't count as open edges
    const key = new Map<string, number>(); const id = new Uint32Array(pos.getCount()); const v = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) { pos.getElement(i, v); const k = v.map((x) => x.toFixed(5)).join(","); if (!key.has(k)) key.set(k, key.size); id[i] = key.get(k)!; }
    const use = new Map<string, number>();
    for (let f = 0; f < idx.getCount() / 3; f++) for (let e = 0; e < 3; e++) {
      const a = id[idx.getScalar(f * 3 + e)], b = id[idx.getScalar(f * 3 + (e + 1) % 3)];
      const k = a < b ? `${a}:${b}` : `${b}:${a}`; use.set(k, (use.get(k) ?? 0) + 1);
    }
    for (const n of use.values()) if (n === 1) open++;
  }
  return open;
}

mkdirSync(outDir, { recursive: true });
// Body
const bodyDoc = await io.read(srcPath);
const openBefore = boundaryEdges(bodyDoc);
const cls = classify(bodyDoc);
const bodyCounts: Record<string, number> = {};
for (const [prim, owner] of cls.owner) bodyCounts[kindOf(prim)] = keepFaces(prim, (f) => owner[f] < 0);
for (const mesh of bodyDoc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) if (prim.getIndices()!.getCount() === 0) prim.dispose();
await bodyDoc.transform(prune());
// compactPrimitive can drop TANGENT on prims that shared accessors; normal-mapped prims need it (G8).
const bodyTangents = ensureFiniteTangents(bodyDoc, { regenerateExisting: false });
const openAfter = boundaryEdges(bodyDoc);
await io.write(join(outDir, `${car}Body.glb`), bodyDoc);

// One wheel
const wIdx = spec.wheels.findIndex((w: any) => w.id === wheelId);
const W = spec.wheels[wIdx];
const wheelDoc = await io.read(srcPath);
const clsW = classify(wheelDoc);
for (const [prim, owner] of clsW.owner) keepFaces(prim, (f) => owner[f] === wIdx);
for (const mesh of wheelDoc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) if (prim.getIndices()!.getCount() === 0) prim.dispose();
await wheelDoc.transform(prune());
// recentre at the hub; rotate the spin axis onto +X (rotation about axis × X)
const ax = norm(W.axis); const tgt: V3 = [1, 0, 0];
const cr: V3 = [ax[1] * tgt[2] - ax[2] * tgt[1], ax[2] * tgt[0] - ax[0] * tgt[2], ax[0] * tgt[1] - ax[1] * tgt[0]];
const s = Math.hypot(...cr), cth = ax[0];
const k = s > 1e-9 ? cr.map((x) => x / s) : [0, 0, 1];
const rot = (v: number[]) => { // Rodrigues
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [0, 1, 2].map((i) => v[i] * cth + kx[i] * s + k[i] * dot * (1 - cth));
};
for (const mesh of wheelDoc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
  const P = prim.getAttribute("POSITION")!; const N = prim.getAttribute("NORMAL"); const T = prim.getAttribute("TANGENT");
  const P2 = P.clone(); P.listParents().forEach(() => {}); const v = [0, 0, 0, 0];
  for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); P2.setElement(i, rot([v[0] - W.center[0], v[1] - W.center[1], v[2] - W.center[2]])); }
  prim.setAttribute("POSITION", P2);
  if (N) { const N2 = N.clone(); for (let i = 0; i < N.getCount(); i++) { N.getElement(i, v); N2.setElement(i, rot([v[0], v[1], v[2]])); } prim.setAttribute("NORMAL", N2); }
  if (T) { const T2 = T.clone(); for (let i = 0; i < T.getCount(); i++) { T.getElement(i, v); const r = rot([v[0], v[1], v[2]]); T2.setElement(i, [...r, v[3]]); } prim.setAttribute("TANGENT", T2); }
}
await wheelDoc.transform(prune());
ensureFiniteTangents(wheelDoc, { regenerateExisting: false });
await io.write(join(outDir, `${car}Wheel.glb`), wheelDoc);

const report = {
  car, source: srcPath, wheelsSpec: `${car}.materials.json .wheels[]`, pads: { radius: R_PAD, halfWidth: W_PAD },
  perWheel: cls.stats, leftover: cls.leftover, bodyFacesKept: bodyCounts,
  bodyOpenEdges: { before: openBefore, after: openAfter, introduced: openAfter - openBefore },
  wheelExtracted: { id: wheelId, center: W.center, axis: W.axis, treadRadius: W.treadRadius, halfWidth: W.halfWidth },
};
const fails: string[] = [];
for (const w of cls.stats) if (w.rubber + w.alloy < MIN_FACES) fails.push(`${w.id}: only ${w.rubber + w.alloy} faces inside cylinder`);
if (cls.leftover.rubber / Math.max(1, cls.leftover.rubberTotal) > LEFTOVER_MAX) fails.push(`leftover rubber ${cls.leftover.rubber}/${cls.leftover.rubberTotal} outside every cylinder`);
(report as any).fails = fails;
writeFileSync(join(outDir, `${car}.cut.json`), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
process.exit(fails.length ? 3 : 0);
