/**
 * `physics.deformable(mesh, ...)` simulates the mesh it is given. A sheet or solid passed by the caller used to be
 * dropped for the built-in 8 x 8 cloth or the 0.8 m cube, with the caller's pins landing on the wrong vertices.
 */
import { describe, expect, it } from "vitest";
import { NeuralDeformableSolver } from "../../../packages/physics/src/gpu/NeuralDeformables";
import { MlsMpmSolver } from "../../../packages/physics/src/gpu/MlsMpmContinuum";

function sheet(n: number, size: number, y: number) {
  const positions: number[] = [], indices: number[] = [], pinnedIndices: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    positions.push(-size / 2 + (i / n) * size, y, -size / 2 + (j / n) * size);
    if (j === 0) pinnedIndices.push(i);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i;
    indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), pinnedIndices };
}

/** A box with split normals: 24 vertices, 8 distinct corners. */
function box(size: number, y: number) {
  const h = size / 2, positions: number[] = [], indices: number[] = [];
  const face = (n: readonly number[], u: readonly number[], v: readonly number[]) => {
    const base = positions.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) for (let c = 0; c < 3; c++) positions.push((n[c]! + a * u[c]! + b * v[c]!) * h + (c === 1 ? y : 0));
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  face([0, 0, 1], [1, 0, 0], [0, 1, 0]); face([0, 0, -1], [-1, 0, 0], [0, 1, 0]);
  face([1, 0, 0], [0, 0, -1], [0, 1, 0]); face([-1, 0, 0], [0, 0, 1], [0, 1, 0]);
  face([0, 1, 0], [1, 0, 0], [0, 0, -1]); face([0, -1, 0], [1, 0, 0], [0, 0, 1]);
  return { positions, indices };
}

const height = (positions: Float32Array) => { let lo = Infinity, hi = -Infinity; for (let i = 1; i < positions.length; i += 3) { lo = Math.min(lo, positions[i]!); hi = Math.max(hi, positions[i]!); } return [lo, hi] as const; };

describe("deformables over a caller mesh", () => {
  it("cloth keeps the caller's sheet, hangs from its pins and does not tear under its own weight or a breeze", () => {
    const mesh = sheet(18, 2.4, 2.6);
    const solver = new NeuralDeformableSolver({ mode: "tearingCloth", weave: "linen", mesh, groundY: 0, wind: [0.5, 0, 1.2] });
    expect(solver.vertexCount).toBe(19 * 19);
    expect(solver.indices.length).toBe(18 * 18 * 6);
    let peak = 0;
    for (let i = 0; i < 90; i++) peak = Math.max(peak, solver.step(1 / 60).maxStrain);
    expect(solver.tearEvents).toHaveLength(0);
    expect(peak).toBeLessThan(0.1);
    expect([...solver.positions.slice(0, 3)]).toEqual([...mesh.positions.slice(0, 3)]);
    expect(solver.positions[18 * 19 * 3 + 1]!).toBeLessThan(0.8);
  });

  it("softbody welds a split-normal box, falls, and lands with its volume", () => {
    const solver = new NeuralDeformableSolver({ mode: "softbody", mesh: box(1, 2), groundY: 0 });
    expect(solver.vertexCount).toBe(9); // 8 corners and the centroid
    expect(solver.indices.length).toBe(36);
    expect(height(solver.positions)[1]).toBeCloseTo(2.5, 5);
    for (let i = 0; i < 180; i++) solver.step(1 / 60);
    const [lo, hi] = height(solver.positions);
    expect(lo).toBeGreaterThan(-0.05);
    expect(hi - lo).toBeGreaterThan(0.7);
    expect(hi - lo).toBeLessThan(1.3);
  });

  it("softbody draws the outer faces of caller tetrahedra", () => {
    const solver = new NeuralDeformableSolver({ mode: "softbody", mesh: { positions: [0, 1, 0, 1, 1, 0, 0, 2, 0, 0, 1, 1, 1, 2, 1], tetrahedra: [0, 1, 2, 3, 1, 2, 3, 4] } });
    expect(solver.vertexCount).toBe(5);
    expect(solver.indices.length).toBe(6 * 3);
    expect(() => new NeuralDeformableSolver({ mode: "softbody", mesh: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], tetrahedra: [0, 1, 2, 9] } })).toThrow(/tetrahedra/);
  });
});

describe("MLS-MPM carries weight", () => {
  it.each([["snow", 0.8], ["jelly", 1.0]] as const)("a %s block keeps standing after a second", (material, minimum) => {
    const solver = new MlsMpmSolver({ material, substeps: 4, particles: 2600, cpuParticleCap: 2600, bounds: { min: [-2, 0, -1.5], max: [2, 4, 1.5] }, gridResolution: 32 });
    solver.emitBlock([0, 0.8, 0], [16, 16, 10], 0.09);
    for (let i = 0; i < 60; i++) solver.step(1 / 60);
    const ys: number[] = [];
    for (let i = 0; i < solver.count; i++) ys.push(solver.positions[i * 3 + 1]!);
    ys.sort((a, b) => a - b);
    expect(ys[Math.floor(ys.length * 0.98)]!).toBeGreaterThan(minimum);
  });
});
