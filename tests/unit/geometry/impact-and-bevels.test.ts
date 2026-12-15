import { describe, expect, it } from "vitest";
import { fractureConvex } from "../../../packages/addons/src/tools/Fracture";
import { boxParityMesh, roundedBoxParityMesh } from "../../../packages/rendering/src/geometry/RoundedBox";
import { teapotGeometry } from "../../../packages/rendering/src/geometry/TeapotGeometry";

const { positions, indices } = boxParityMesh(2, 2, 2);
const box = { positions, indices: indices! };
const options = {
  // Local (x,y,z) -> (7-3y, -4+2x, 2+z).
  worldMatrix: [0,2,0,0, -3,0,0,0, 0,0,1,0, 7,-4,2,1],
  impact: { point: [7.75, -3.25, 3], normal: [0,0,1], radialCuts: 3 },
  mass: 42, velocity: [1,2,3], angularVelocity: [0,0,2],
} as const;

describe("impact fracture", () => {
  it("cuts around a world-space hit and retains watertight, moving fragments", () => {
    const { fragments } = fractureConvex(box, options);
    expect(fragments).toHaveLength(6);
    expect(fragments.reduce((sum, f) => sum + f.mass, 0)).toBeCloseTo(42, 8);
    for (const f of fragments) {
      const [x, y] = f.centroid;
      expect(f.mass).toBeCloseTo(42 * f.volume / 8);
      expect(f.velocity[0]).toBeCloseTo(1 - 4*x);
      expect(f.velocity[1]).toBeCloseTo(2 - 6*y);
      expect(f.velocity[2]).toBe(3);
      expect(f.angularVelocity).toEqual([0,0,2]);
      // Parsing the result rechecks exactly paired edges and opposite winding.
      expect(fractureConvex(f.geometry, { pieces: 1 }).fragments[0]!.volume).toBeCloseTo(f.volume);
      const { positions: p, normals: n, groups } = f.geometry;
      const caps = groups.filter(g => g.materialIndex === 1);
      expect(caps.length).toBeGreaterThan(0);
      for (const cap of caps) for (let i = 3*cap.start; i < 3*(cap.start + cap.count); i += 3) {
        expect(n[i+2]).toBeCloseTo(0);
        expect(n[i]! * (p[i]! - 0.375) + n[i+1]! * (p[i+1]! + 0.25)).toBeCloseTo(0);
      }
    }
  });

  it("keeps shared edges closed on axial, grazing and oblique cuts after a second split", () => {
    for (const normal of [[0,0,1], [1,0,0], [0.33,0.1,1]] as const) {
      for (const point of [[0,0,1], [0,0.3,1], [0.5,0.3,1]] as const) {
        for (const radialCuts of [2, 3, 6]) {
          const { fragments } = fractureConvex(box, { impact: { point, normal, radialCuts, secondaryCuts: 1 } });
          const recutVolume = fragments.reduce((sum, f) =>
            sum + fractureConvex(f.geometry, { pieces: 1 }).fragments[0]!.volume, 0);
          expect(recutVolume).toBeCloseTo(8, 5);
        }
      }
    }
  });

  it("bounds secondary splits and preserves mass", () => {
    const cuts = { ...options, impact: { ...options.impact, secondaryCuts: 3 }, seed: 27 };
    const { fragments } = fractureConvex(box, cuts);
    expect(fragments).toHaveLength(9);
    expect(fragments.reduce((sum, f) => sum + f.mass, 0)).toBeCloseTo(42);
    expect(() => fractureConvex(box, { ...cuts, maxFragments: 8 })).toThrow(/budget/);
    expect(() => fractureConvex(box, { ...cuts, worldMatrix: Array(16).fill(0) })).toThrow(/affine/);
    expect(() => fractureConvex(box, { ...cuts, mass: -1 })).toThrow(/mass/);
    expect(() => fractureConvex(box, { ...cuts, pieces: 2 })).toThrow(/combined/);
  });
});

it("keeps checker spacing uniform through both bevels and a long flat span", () => {
  const params = { width: 12, height: 4, depth: 3, segments: 6, radius: 1 };
  const mesh = roundedBoxParityMesh({ ...params, uvLayout: "arcLength" });
  const grid = roundedBoxParityMesh(params);
  expect(mesh.groups?.map(g => g.materialIndex)).toEqual([0,1,2,3,4,5]);
  expect(mesh.groups).toEqual(grid.groups);
  expect(mesh.positions).toEqual(grid.positions);
  expect(mesh.uvs![2]).not.toBe(grid.uvs![2]);
  const count = 2 * params.segments + 1;
  const rates: number[] = [];
  for (let col = 0; col < count; col++) {
    const i = mesh.groups![4]!.start + 6 * (params.segments * count + col);
    const p = mesh.positions;
    const distance = Math.hypot(p[3*i]! - p[3*i+3]!, p[3*i+2]! - p[3*i+5]!);
    rates.push((mesh.uvs![2*i+2]! - mesh.uvs![2*i]!) / distance);
  }
  expect(Math.max(...rates) / Math.min(...rates)).toBeLessThan(1.05);
});

describe("patch teapot", () => {
  const simple = { segments: 3, lid: false, handle: false, spout: false };
  it("removes only the bottom cap and preserves the other patches", () => {
    const full = teapotGeometry(simple);
    const open = teapotGeometry({ ...simple, base: false });
    const cap = teapotGeometry({ ...simple, body: false, base: true });
    expect(cap.indices!.length).toBeGreaterThan(0);
    expect(full.positions).toEqual([...cap.positions, ...open.positions]);
    expect(full.uvs).toEqual([...cap.uvs!, ...open.uvs!]);
    expect(full.indices!.length).toBe(cap.indices!.length + open.indices!.length);
  });
  it("stretches height and corrects normals", () => {
    const full = teapotGeometry(simple);
    const tall = teapotGeometry({ ...simple, aspect: 2 });
    expect(tall.positions).toEqual(full.positions.map((v,i) => i % 3 === 1 ? v * 2 : v));
    for (let i = 0; i < full.positions.length; i += 3) {
      const [x,y,z] = full.normals!.slice(i,i+3);
      expect(tall.normals![i+1]).toBeCloseTo(y! / 2 / Math.hypot(x!, y!/2, z!));
    }
    expect(() => teapotGeometry({ aspect: 0 })).toThrow(/aspect/);
  });
  it("fits each sampled lid edge to the rim at every supported resolution", () => {
    const settings = { handle: false, spout: false, base: false };
    expect(teapotGeometry({ ...settings, body: false, fitLid: false }).positions[0]).toBe(0.50);
    let worstGap = 0;
    for (let segments = 1; segments <= 64; segments++) {
      const { positions: p } = teapotGeometry({ ...settings, segments, fitLid: true });
      const side = segments + 1;
      for (let q = 0; q < 4; q++) for (let j = 0; j < side; j++) {
        const rim = 3 * (((8 + q) * side + segments) * side + j);
        const lid = 3 * ((12 + q) * side * side + j);
        worstGap = Math.max(worstGap, Math.hypot(p[rim]! - p[lid]!, p[rim+1]! - p[lid+1]!, p[rim+2]! - p[lid+2]!));
      }
    }
    expect(worstGap / 1.19).toBeLessThan(0.005);
  }, 30000);
});
