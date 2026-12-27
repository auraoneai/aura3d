import { describe, expect, it } from "vitest";
import { bevelAuraMesh, type AuraCustomGeometrySpec, type AuraMeshModifierResult } from "@aura3d/engine/geometry-tools";
import { latheGeometry } from "@aura3d/engine/procedural";

type Vec3 = [number, number, number];

/** A prism over a counter-clockwise outline, with its own vertices and UVs per face so that every edge is a seam. */
function prism(outline: readonly (readonly [number, number])[], capTriangles: readonly Vec3[], height = 1): AuraCustomGeometrySpec {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [], colors: number[] = [];
  const face = (points: readonly Vec3[], triangles: readonly Vec3[], shade: number): void => {
    const base = positions.length / 3;
    points.forEach((p, i) => { positions.push(...p); uvs.push(i % 2, i >> 1 & 1); colors.push(shade, 0, 0, 1); });
    for (const t of triangles) indices.push(base + t[0], base + t[1], base + t[2]);
  };
  face(outline.map(([x, y]) => [x, y, height]), capTriangles, 0);
  face(outline.map(([x, y]) => [x, y, 0]), capTriangles.map(([a, b, c]) => [a, c, b]), 1);
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    face([[x, y, 0], [nx, ny, 0], [nx, ny, height], [x, y, height]], [[0, 1, 2], [0, 2, 3]], 2 + i);
  });
  return { kind: "aura-custom-geometry", positions, uvs, colors, indices };
}
const cube = (): AuraCustomGeometrySpec => prism([[0, 0], [1, 0], [1, 1], [0, 1]], [[0, 1, 2], [0, 2, 3]]);
/** Area 3 with one inward corner at (1, 1). */
const bracket = (): AuraCustomGeometrySpec => prism([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]]);

function read({ geometry }: AuraMeshModifierResult) {
  const p = geometry.positions as Float32Array, n = geometry.normals as Float32Array, indices = Array.from(geometry.indices as Uint16Array);
  const at = (values: ArrayLike<number>, i: number): Vec3 => [values[i * 3]!, values[i * 3 + 1]!, values[i * 3 + 2]!];
  const edges = new Map<string, number>();
  let volume = 0, worstNormal = 1, smallestArea = Infinity;
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const [a, b, c] = tri.map((i) => at(p, i)) as [Vec3, Vec3, Vec3];
    for (const [from, to] of [[a, b], [b, c], [c, a]]) edges.set(`${from}|${to}`, (edges.get(`${from}|${to}`) ?? 0) + 1);
    const [u, v] = [b.map((x, i) => x - a[i]!), c.map((x, i) => x - a[i]!)] as [Vec3, Vec3];
    const cross: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...cross);
    smallestArea = Math.min(smallestArea, length / 2);
    volume += (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]) / 6;
    for (const i of tri) worstNormal = Math.min(worstNormal, at(n, i).reduce((sum, x, k) => sum + (x * cross[k]!) / length, 0));
  }
  const closed = edges.size > 0 && [...edges].every(([key, uses]) => uses === 1 && edges.get(key.split("|").reverse().join("|")) === 1);
  return { closed, volume, worstNormal, smallestArea, unitNormals: Array.from({ length: n.length / 3 }, (_, i) => Math.hypot(...at(n, i))).every((x) => Math.abs(x - 1) < 1e-5) };
}

/** Unit cube less 12 edge prisms of area w^2/2 over the shortened edges and 5/6 of each of the 8 corner cubes. */
const chamferedCube = (w: number): number => 1 - 12 * (w ** 2 / 2) * (1 - 2 * w) - 8 * (5 / 6) * w ** 3;

describe("bevelAuraMesh", () => {
  it("chamfers a cube into a closed solid with 12 strips and 8 corner triangles", () => {
    const source = cube();
    const result = bevelAuraMesh(source, { width: 0.1 });
    expect(result.stats).toMatchObject({ inputTriangles: 12, outputTriangles: 12 + 24 + 8 });
    expect(result.diagnostics[0]).toEqual({ code: "edges-beveled", message: "Beveled 12 edges with width 0.1." });
    const mesh = read(result);
    expect(mesh.closed).toBe(true);
    expect(mesh.unitNormals).toBe(true);
    // Every face of a chamfered cube is flat, so its normals are exactly the face normals.
    expect(mesh.worstNormal).toBeGreaterThan(0.9999);
    expect(mesh.volume).toBeCloseTo(chamferedCube(0.1), 5);
    expect(result.geometry.bounds).toEqual({ min: [0, 0, 0], max: [1, 1, 1] });
    expect(source.positions).toEqual(cube().positions);
  });

  it.each([2, 3, 4, 16])("rounds a cube with %i segments", (segments) => {
    const mesh = read(bevelAuraMesh(cube(), { width: 0.2, segments }));
    expect(mesh.closed).toBe(true);
    expect(mesh.worstNormal).toBeGreaterThan(0.75);
    expect(mesh.smallestArea).toBeGreaterThan(0);
    const w = 0.2, core = 1 - 2 * w;
    const sphere = (4 / 3) * Math.PI * w ** 3;
    // The 12 edges are quarter circles drawn with straight segments, which is exact. The 8 corners together make a
    // sphere of radius w, and its flat facets lose a share that falls with the square of the segment count.
    const edges = 12 * core * w ** 2 * (segments / 2) * Math.sin(Math.PI / (2 * segments));
    const withoutCorners = core ** 3 + 6 * w * core ** 2 + edges;
    expect(mesh.volume).toBeLessThan(withoutCorners + sphere);
    expect(mesh.volume).toBeGreaterThan(withoutCorners + sphere * (1 - 1.6 / segments ** 2));
  });

  it.each([1, 2, 4, 5])("bevels a bracket with an inward edge using %i segments", (segments) => {
    const mesh = read(bevelAuraMesh(bracket(), { width: 0.1, segments }));
    expect(mesh.closed).toBe(true);
    expect(mesh.worstNormal).toBeGreaterThan(0);
    expect(mesh.volume).toBeLessThan(3);
    expect(mesh.volume).toBeGreaterThan(2.85);
  });

  it.each([1, 3])("bevels only the rims of a cylinder (%i segments)", (segments) => {
    const result = bevelAuraMesh(latheGeometry({ profile: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], segments: 24 }), { width: 0.05, segments });
    expect(result.diagnostics[0]!.message).toBe("Beveled 48 edges with width 0.05.");
    const mesh = read(result);
    expect(mesh.closed).toBe(true);
    expect(mesh.worstNormal).toBeGreaterThan(0.9);
    const full = 0.5 * 24 * 0.5 * Math.sin((2 * Math.PI) / 24);
    expect(mesh.volume).toBeLessThan(full);
    expect(mesh.volume).toBeGreaterThan(full * 0.98);
  });

  it("bevels corners where inward and outward edges meet", () => {
    // A 2x2x2 block without one of its eight cubes: three inward edges meet at its centre and run out to the faces.
    const blocks = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1]] as const;
    const filled = new Set(blocks.map(String));
    const positions: number[] = [], indices: number[] = [];
    for (const block of blocks) for (let axis = 0; axis < 3; axis++) for (const side of [0, 1]) {
      const beside: Vec3 = [...block];
      beside[axis] = beside[axis]! + (side ? 1 : -1);
      if (filled.has(String(beside))) continue;
      const base = positions.length / 3;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
        const corner: Vec3 = [...block];
        corner[axis] = corner[axis]! + side;
        corner[(axis + 1) % 3] = corner[(axis + 1) % 3]! + u;
        corner[(axis + 2) % 3] = corner[(axis + 2) % 3]! + v;
        positions.push(...corner);
      }
      indices.push(...(side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((i) => base + i));
    }
    for (const segments of [1, 2, 5]) {
      const result = bevelAuraMesh({ kind: "aura-custom-geometry", positions, indices }, { width: 0.1, segments });
      expect(result.diagnostics[0]!.code).toBe("edges-beveled");
      const mesh = read(result);
      expect(mesh.closed, String(segments)).toBe(true);
      expect(mesh.worstNormal, String(segments)).toBeGreaterThan(0);
      expect(mesh.volume).toBeLessThan(7);
      expect(mesh.volume).toBeGreaterThan(6.8);
    }
  });

  it("tapers an edge that fades out", () => {
    // A pyramid-like tent whose ridge flattens to nothing at one end.
    const positions = [0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 4, 0, 2, 2, 0.4, 2, 0, 1.2];
    const source: AuraCustomGeometrySpec = { kind: "aura-custom-geometry", positions, indices: [0, 2, 1, 0, 3, 2, 0, 1, 5, 1, 4, 5, 0, 5, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4] };
    for (const creaseAngle of [0.3, 0.6, 1]) for (const segments of [1, 3]) {
      const result = bevelAuraMesh(source, { width: 0.1, segments, creaseAngle });
      expect(result.diagnostics[0]!.code).toBe("edges-beveled");
      expect(read(result).closed, `${creaseAngle} ${segments}`).toBe(true);
    }
  });

  it("keeps each face's UVs and colours and gives new faces those of a neighbour", () => {
    const source = { ...cube(), attributes: { part: { itemSize: 1 as const, data: Float32Array.from({ length: 24 }, (_, i) => i >> 2) } }, groups: [{ start: 0, count: 36, materialIndex: 4 }] };
    const { geometry, stats } = bevelAuraMesh(source, { width: 0.1, segments: 4 });
    const colors = geometry.colors as Float32Array, part = geometry.attributes!.part!.data as Float32Array;
    expect(geometry.uvs).toHaveLength(stats.outputVertices * 2);
    expect(new Set(geometry.uvs as Float32Array)).toEqual(new Set([0, 1]));
    expect(part).toHaveLength(stats.outputVertices);
    for (let i = 0; i < part.length; i++) expect(colors[i * 4]).toBe(part[i]);
    expect(geometry.groups).toEqual([{ start: 0, count: stats.outputTriangles * 3, materialIndex: 4 }]);
  });

  it("clamps an oversized width and says so", () => {
    const result = bevelAuraMesh(cube(), { width: 5 });
    expect(result.diagnostics[0]!.message).toBe("Beveled 12 edges with width 0.45, reduced from 5 to fit the mesh.");
    expect(read(result).closed).toBe(true);
    expect(read(result).volume).toBeCloseTo(chamferedCube(0.45), 5);
  });

  it("returns a smooth sphere unchanged", () => {
    const profile = Array.from({ length: 17 }, (_, i): [number, number] => [i % 16 === 0 ? 0 : Math.sin((i / 16) * Math.PI), -Math.cos((i / 16) * Math.PI)]);
    const sphere = latheGeometry({ profile, segments: 32 });
    const result = bevelAuraMesh(sphere, { width: 0.1 });
    expect(result.geometry).toBe(sphere);
    expect(result.diagnostics).toEqual([{ code: "edges-beveled", message: expect.stringContaining("Beveled 0 edges") }]);
  });

  it("returns an open or non-manifold mesh unchanged with a diagnostic", () => {
    const closed = cube();
    const open = { ...closed, indices: (closed.indices as number[]).slice(3) };
    // Two cubes that share one corner point.
    const second = (closed.positions as number[]).map((x) => x + 1);
    const touching: AuraCustomGeometrySpec = {
      kind: "aura-custom-geometry", positions: [...(closed.positions as number[]), ...second],
      indices: [...(closed.indices as number[]), ...(closed.indices as number[]).map((i) => i + 24)]
    };
    for (const source of [open, touching]) {
      const result = bevelAuraMesh(source, { width: 0.1 });
      expect(result.geometry).toBe(source);
      expect(result.diagnostics.map(({ code }) => code)).toEqual(["target-unreachable"]);
    }
  });

  it("rejects bad options and data it cannot carry", () => {
    for (const options of [{ width: 0 }, { width: NaN }, { width: 1, segments: 0 }, { width: 1, segments: 1.5 }, { width: 1, segments: 17 }, { width: 1, creaseAngle: 0 }, { width: 1, creaseAngle: Math.PI }]) {
      expect(() => bevelAuraMesh(cube(), options), JSON.stringify(options)).toThrow(RangeError);
    }
    const morphTargets = [{ positions: new Float32Array(72) }];
    expect(() => bevelAuraMesh({ ...cube(), morphTargets }, { width: 0.1 })).toThrow(/morph targets/);
    expect(() => bevelAuraMesh({ ...cube(), groups: [{ start: 0, count: 18 }, { start: 18, count: 18 }] }, { width: 0.1 })).toThrow(/material group/);
    expect(() => bevelAuraMesh({ ...cube(), drawRange: { start: 0, count: 18 } }, { width: 0.1 })).toThrow(/draw range/);
  });
});
