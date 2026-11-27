// Re-fit mirrored wheel hubs on the source mesh (lane-l1 wheelHubs → infra cut).
// For every hub: count source vertices inside the cylinder (radius×1.05, ±width/2 along
// the car's axleAxisSource). Mirrored hubs are re-fitted by a coarse-to-fine grid search of
// the centre (±0.6 m, then ±0.1 m) maximising that count; radius/width/axis are kept.
// A hub is usable only with >= MIN_VERTS vertices inside after the fit.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/refit-wheel-hubs.mts <l1.json> <route> <carKey> [...]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeOptimizeIo } from "../asset-optimize/pipeline.js";

const MIN_VERTS = 1000;
const [l1Path, route, ...cars] = process.argv.slice(2);
const l1 = JSON.parse(readFileSync(l1Path, "utf8"));
const io = await makeOptimizeIo();

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

async function positions(file: string): Promise<Float32Array> {
  const doc = await io.read(file);
  const out: number[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const p = prim.getAttribute("POSITION")!;
      const v = [0, 0, 0];
      for (let i = 0; i < p.getCount(); i++) {
        p.getElement(i, v);
        out.push(m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]);
      }
    }
  }
  return new Float32Array(out);
}

function count(pos: Float32Array, c: V3, axis: V3, radius: number, width: number) {
  let inCyl = 0, inBand = 0;
  const r = radius * 1.05, hw = width / 2;
  for (let i = 0; i < pos.length; i += 3) {
    const d: V3 = [pos[i] - c[0], pos[i + 1] - c[1], pos[i + 2] - c[2]];
    const along = dot(d, axis);
    if (Math.abs(along) > hw) continue;
    const rad = Math.hypot(d[0] - axis[0] * along, d[1] - axis[1] * along, d[2] - axis[2] * along);
    if (rad <= r) { inCyl++; if (rad >= radius * 0.85) inBand++; }
  }
  return { inCyl, inBand };
}

const result: Record<string, unknown> = {};
for (const car of cars) {
  const spec = l1.wheelHubs.cars[car];
  const pos = await positions(join(route, "assets/idol", `${car}.glb`));
  const axis = spec.axleAxisSource as V3;
  const hubs = [];
  // Geometry constraint so the search cannot collapse two hubs onto one tyre:
  // a fitted hub keeps >= 0.8 × the lane's wheelbase from every hub on the other
  // axle and >= 0.8 × the lane's track from its same-axle partner (lane centres
  // for measured hubs, fitted centres for already-fitted mirrored hubs).
  const lane = Object.fromEntries(spec.hubs.map((h: any) => [h.id, h.center as V3]));
  const wheelbase = Math.hypot(...sub(lane.frontLeft, lane.rearLeft));
  const track = Math.hypot(...sub(lane.frontLeft, lane.frontRight));
  const finalCentre = (id: string) => (hubs.find((x) => x.id === id)?.centerFitted as V3 | undefined) ?? lane[id];
  const allowed = (id: string, c: V3) => {
    for (const other of Object.keys(lane)) {
      if (other === id) continue;
      const sameAxle = other.slice(0, 4) === id.slice(0, 4);
      const need = 0.8 * (sameAxle ? track : wheelbase);
      if (Math.hypot(...sub(c, finalCentre(other))) < need) return false;
    }
    return true;
  };
  for (const h of spec.hubs) {
    const original = count(pos, h.center, axis, h.radius, h.width);
    let best = { c: h.center as V3, ...original };
    if (h.mirrored) {
      best = { c: h.center as V3, inCyl: -1, inBand: 0 };
      for (const [span, step] of [[0.6, 0.06], [0.1, 0.01]] as const) {
        const base = best.inCyl < 0 ? (h.center as V3) : best.c;
        for (let dx = -span; dx <= span + 1e-9; dx += step)
          for (let dy = -span; dy <= span + 1e-9; dy += step)
            for (let dz = -span; dz <= span + 1e-9; dz += step) {
              const c: V3 = [base[0] + dx, base[1] + dy, base[2] + dz];
              if (!allowed(h.id, c)) continue;
              const n = count(pos, c, axis, h.radius, h.width);
              if (n.inCyl > best.inCyl) best = { c, ...n };
            }
      }
      if (best.inCyl < 0) best = { c: h.center as V3, ...original };
    }
    // A fitted centre must not overlap another hub (two cuts on one tyre).
    hubs.push({
      id: h.id, mirrored: h.mirrored, radius: h.radius, width: h.width, steers: h.steers,
      centerLane: h.center, verticesLane: original.inCyl,
      centerFitted: best.c.map((v) => Number(v.toFixed(4))), verticesFitted: best.inCyl, tyreBandFitted: best.inBand,
      shiftM: Number(Math.hypot(...sub(best.c, h.center as V3)).toFixed(3)),
      usable: best.inCyl >= MIN_VERTS,
    });
  }
  for (let i = 0; i < hubs.length; i++) for (let j = i + 1; j < hubs.length; j++) {
    const d = Math.hypot(...sub(hubs[i].centerFitted as V3, hubs[j].centerFitted as V3));
    if (d < (hubs[i].radius + hubs[j].radius)) { hubs[i].usable = false; hubs[j].usable = false; (hubs[i] as any).overlapWith = hubs[j].id; (hubs[j] as any).overlapWith = hubs[i].id; }
  }
  result[car] = { axleAxisSource: axis, minVertices: MIN_VERTS, vertexCount: pos.length / 3, hubs, cuttable: hubs.every((h) => h.usable) };
}
console.log(JSON.stringify(result, null, 1));
