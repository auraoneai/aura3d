import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { computeAuraMikkTSpaceTangents, type AuraMikkTSpaceModule } from "../../../packages/engine/src/public/geometry-tools";
import type { AuraCustomGeometrySpec } from "../../../packages/engine/src/agent-api/RootGeometry";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";
import { createProductionPrimitiveGeometry } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { estimateAuraGeometryMemory, weldAuraGeometry, quantizeAuraGeometry, dequantizeAuraGeometry } from "../../../packages/engine/src/public/geometry-tools";

// three.js r187 parity: BufferGeometryUtils.computeMikkTSpaceTangents. The reference implementation is
// the standalone MIT-licensed `mikktspace` package (a dev dependency already used by the glTF tangent
// test); the engine function must hand it the unwelded streams and apply three's sign convention.
const mikk = createRequire(import.meta.url)("mikktspace") as AuraMikkTSpaceModule;

const quad: AuraCustomGeometrySpec = {
  kind: "aura-custom-geometry",
  positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3]
};

/** A UV sphere: curved, with a UV seam and poles, so tangents differ per corner. */
function sphere(rings: number, sectors: number): AuraCustomGeometrySpec {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let r = 0; r <= rings; r += 1) for (let s = 0; s <= sectors; s += 1) {
    const phi = (r / rings) * Math.PI, theta = (s / sectors) * Math.PI * 2;
    const n = [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
    positions.push(...n); normals.push(...n); uvs.push(s / sectors, r / rings);
  }
  for (let r = 0; r < rings; r += 1) for (let s = 0; s < sectors; s += 1) {
    const a = r * (sectors + 1) + s, b = a + sectors + 1;
    indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  return { kind: "aura-custom-geometry", positions, normals, uvs, indices };
}

describe("computeAuraMikkTSpaceTangents", () => {
  it("keeps an authored frame for each side of a mirrored seam through packing and upload", () => {
    const mirrored: AuraCustomGeometrySpec = {
      ...quad,
      positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 0],
      indices: [0, 1, 2, 3, 4, 5]
    };
    const result = computeAuraMikkTSpaceTangents(mirrored, mikk);
    const spec = geometry.define({ ...result.geometry, tangents: result.tangents });
    const componentSigns = [0, 1, 2, 3, 4, 5].map((corner) => result.tangents[corner * 4 + 3]);
    expect(componentSigns).toEqual([-1, -1, -1, 1, 1, 1]);
    const welded = weldAuraGeometry(spec).geometry;
    expect(welded.positions).toHaveLength(18);
    const quantized = quantizeAuraGeometry(welded);
    expect(quantized.uncompressedFields).toContain("tangents");
    const restored = dequantizeAuraGeometry(quantized);
    expect(restored.tangents).toEqual(result.tangents);
    expect(estimateAuraGeometryMemory(spec).logicalUpload.vertexStrideBytes).toBe(48);

    const compiled = createProductionPrimitiveGeometry(geometry.custom(restored).toJSON());
    try {
      const buffer = compiled.vertexBuffer;
      expect(buffer.format.getAttribute("tangent")).toMatchObject({ shaderName: "a_tangent", shaderLocation: 3, type: "float32", components: 4 });
      for (let corner = 0; corner < 6; corner += 1) {
        expect(buffer.getAttribute(corner, "tangent")).toEqual(Array.from(result.tangents.slice(corner * 4, corner * 4 + 4)));
      }
    } finally {
      compiled.dispose();
    }
  });

  it("rejects malformed, missing, and unrepresentable tangent components before building geometry", () => {
    const valid = Array.from({ length: 16 }, () => 1);
    const missing = valid.slice();
    delete missing[5];
    for (const tangents of [valid.slice(1), missing, [...valid.slice(1), Infinity], [...valid.slice(1), Number.MAX_VALUE]]) {
      expect(() => geometry.define({ ...quad, tangents })).toThrow(/tangents.*finite/i);
    }
  });
  it("returns a non-indexed triangle list with one xyzw tangent per corner", () => {
    const { geometry, tangents } = computeAuraMikkTSpaceTangents(quad, mikk);
    expect(geometry.indices ?? []).toHaveLength(0);
    expect(geometry.positions).toHaveLength(18);
    expect(tangents).toHaveLength(24);
    // U grows along +X on this quad, so every tangent is +X. With the default sign flip (glTF UVs)
    // the handedness is -1 for a V that grows upwards.
    for (let i = 0; i < 6; i += 1) {
      expect(tangents[i * 4]).toBeCloseTo(1, 6);
      expect(tangents[i * 4 + 1]).toBeCloseTo(0, 6);
      expect(tangents[i * 4 + 2]).toBeCloseTo(0, 6);
      expect(tangents[i * 4 + 3]).toBe(-1);
    }
    const unflipped = computeAuraMikkTSpaceTangents(quad, mikk, { negateSign: false }).tangents;
    for (let i = 0; i < 6; i += 1) expect(unflipped[i * 4 + 3]).toBe(1);
  });

  it("matches the reference codec on a curved mesh, corner for corner", () => {
    const source = sphere(8, 12);
    const { geometry, tangents } = computeAuraMikkTSpaceTangents(source, mikk);
    const corners = (source.indices as number[]).length;
    expect(tangents).toHaveLength(corners * 4);
    // Reference: unweld by hand and call the codec directly.
    const pick = (data: ArrayLike<number>, size: number) => Float32Array.from((source.indices as number[]).flatMap((v) => Array.from({ length: size }, (_, c) => data[v * size + c]!)));
    const expected = mikk.generateTangents(pick(source.positions as number[], 3), pick(source.normals as number[], 3), pick(source.uvs as number[], 2));
    let worst = 0;
    for (let i = 0; i < corners; i += 1) {
      for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(tangents[i * 4 + c]! - expected[i * 4 + c]!));
      expect(tangents[i * 4 + 3]).toBe(-expected[i * 4 + 3]!);
    }
    expect(worst).toBe(0);
    // Unit length and perpendicular to the normal at every non-degenerate corner.
    const normals = geometry.normals as Float32Array;
    let checked = 0;
    for (let i = 0; i < corners; i += 1) {
      const t = [tangents[i * 4]!, tangents[i * 4 + 1]!, tangents[i * 4 + 2]!];
      const length = Math.hypot(t[0]!, t[1]!, t[2]!);
      if (length < 0.5) continue;
      checked += 1;
      expect(length).toBeCloseTo(1, 4);
      expect(Math.abs(t[0]! * normals[i * 3]! + t[1]! * normals[i * 3 + 1]! + t[2]! * normals[i * 3 + 2]!)).toBeLessThan(1e-4);
    }
    expect(checked).toBeGreaterThan(corners * 0.8);
  });

  it("does not hand the codec the caller's arrays and leaves the source untouched", () => {
    const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0]);
    const seen: Float32Array[] = [];
    const spy: AuraMikkTSpaceModule = {
      generateTangents(p, n, u) { seen.push(p, n, u); p.fill(99); return mikk.generateTangents(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0]), n, u); }
    };
    const result = computeAuraMikkTSpaceTangents({ kind: "aura-custom-geometry", positions, normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 1, 1]), indices: [] }, spy);
    expect(seen[0]).not.toBe(positions);
    expect(Array.from(positions)).toEqual([-1, -1, 0, 1, -1, 0, 1, 1, 0]);
    expect(result.tangents).toHaveLength(12);
  });

  it("rejects geometry it cannot process and a codec that returns the wrong size", () => {
    expect(() => computeAuraMikkTSpaceTangents({ ...quad, uvs: undefined }, mikk)).toThrow(/normal and uv/);
    expect(() => computeAuraMikkTSpaceTangents({ ...quad, normals: undefined }, mikk)).toThrow(/normal and uv/);
    expect(() => computeAuraMikkTSpaceTangents({ kind: "aura-custom-geometry", positions: [0, 0, 0, 1, 0, 0], indices: [], topology: "lines" }, mikk)).toThrow(/triangle/);
    expect(() => computeAuraMikkTSpaceTangents(quad, {} as AuraMikkTSpaceModule)).toThrow(/generateTangents/);
    expect(() => computeAuraMikkTSpaceTangents(quad, { generateTangents: () => new Float32Array(4) })).toThrow(/expected 24/);
    expect(computeAuraMikkTSpaceTangents({ kind: "aura-custom-geometry", positions: [], normals: [], uvs: [], indices: [] }, mikk).tangents).toHaveLength(0);
  });
});
