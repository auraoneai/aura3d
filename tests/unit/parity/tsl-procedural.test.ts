import { describe, expect, it, vi } from "vitest";
import { TslNode, construct } from "../../../packages/engine/src/agent-api/nodes/tsl/ir.js";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret.js";
import { compileTslMaterial } from "../../../packages/engine/src/agent-api/nodes/tsl/emit.js";
import { tslMath as math } from "../../../packages/engine/src/agent-api/nodes/tsl/math.js";
import { shaderGraph } from "../../../packages/engine/src/agent-api/nodes/shaderGraph.js";

// Skip device and material allocation. Graph validation and both compilers run unchanged.
vi.mock("@aura3d/rendering", () => ({}));
vi.mock("../../../packages/engine/src/agent-api/compiler/customMaterial.js", () => ({}));
const uv = new TslNode("vec2", { k: "builtin", name: "uv" });
const position = new TslNode("vec3", { k: "builtin", name: "positionLocal" });

describe("seeded procedural expressions", () => {
  it("matches the Bayer matrix and translates across negative tile boundaries", () => {
    const tile = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (const seed of [0, 7]) {
      const node = math.bayer(uv, 4, seed);
      tile.forEach((rank, i) => {
        const pixel = [i % 4 - seed - 4, Math.floor(i / 4) - Math.floor(seed / 4)];
        expect(evaluateTsl(node, { uv: pixel }).value).toEqual([(rank + 0.5) / 16]);
      });
    }
    for (const size of [2, 8, 16] as const) {
      const node = math.bayer(uv, size);
      const values = Array.from({ length: size ** 2 }, (_, i) =>
        evaluateTsl(node, { uv: [i % size, Math.floor(i / size)] }).value[0]);
      expect(new Set(values).size).toBe(size ** 2);
    }
  });

  it("agrees with a brute-force 7x7 search for the nearest site and cell id", () => {
    const jitter = (n: number) => 0.25 + (((2 * n + 1) * n) & 255) / 512;
    for (const seed of [0, 7, -3]) {
      const node = math.voronoiNoise(uv, seed);
      for (const [x, y] of [[0, 0], [-2.11, 9.99], [12.75, 0.01], [0.8, -0.5]] as const) {
        let best = [Infinity];
        for (let j = Math.floor(y) - 3; j <= Math.floor(y) + 3; j++) {
          for (let i = Math.floor(x) - 3; i <= Math.floor(x) + 3; i++) {
            const d = Math.hypot(i + jitter(17 * i + 73 * j + seed) - x, j + jitter(61 * i + 29 * j + seed) - y);
            if (d < best[0]!) best = [d, i, j];
          }
        }
        const result = evaluateTsl(node, { uv: [x, y] }).value;
        expect(result.slice(1)).toEqual(best.slice(1));
        expect(result[0]).toBeCloseTo(best[0]!, 10);
      }
    }
  });

  it("produces a nonzero divergence-free field", () => {
    const field = math.curlNoise(position, 9);
    const sample = (p: number[]) => evaluateTsl(field, { positionLocal: p }).value;
    const h = 0.001;
    for (const p of [[0, 0, 0], [-0.25, 2, 0.7], [1, 1, 1]]) {
      expect(Math.hypot(...sample(p))).toBeGreaterThan(0.01);
      const divergence = p.reduce((sum, _, i) => {
        const axis = (d: number) => sample(p.map((v, j) => i === j ? v + d : v))[i]!;
        return sum + (axis(h) - axis(-h)) / (2 * h);
      }, 0);
      expect(Math.abs(divergence)).toBeLessThan(1e-3);
    }
  });

  it("composes the three expressions with a dynamic seed in one lit material", () => {
    const seed = new TslNode("float", { k: "builtin", name: "time" });
    const colorNode = math.curlNoise(position, seed).mul(math.bayer(uv, 8, seed));
    const roughnessNode = math.voronoiNoise(uv.mul(16), seed).x;
    const { graph } = shaderGraph.fromTsl({ colorNode, roughnessNode });
    expect(shaderGraph.compile(graph, "wgsl").material?.requiresLighting).toBe(true);
    expect(shaderGraph.compile(graph, "glsl").material?.requiresLighting).toBe(true);
  });

  it("rejects malformed inputs", () => {
    expect(() => math.bayer(uv, 3 as 4)).toThrow();
    expect(() => math.voronoiNoise(position)).toThrow();
    expect(() => math.curlNoise(uv)).toThrow();
    expect(() => shaderGraph.fromTslExpression(uv, { prefix: "bad id" })).toThrow(/identifier/);
    expect(() => shaderGraph.fromTslExpression(uv, { bindings: new Map([[uv, ""]]) })).toThrow(/graph ids/);
    expect(() => math.bayer(uv, 2, position)).toThrow();
  });

  for (const [name, input, colorNode] of [
    ["bayer", uv, construct("vec3", [math.bayer(uv)])],
    ["curl", position, math.curlNoise(position)],
    ["voronoi", uv, math.voronoiNoise(uv)]
  ] as const) {
    it(`compiles ${name} for unlit and lit materials and compute storage writes`, () => {
      const direct = compileTslMaterial({ colorNode });
      expect(direct.fragment).toContain("void main");
      expect(direct.wgsl?.fragment).toContain("@fragment");
      const { graph } = shaderGraph.fromTsl({ colorNode, roughnessNode: 0.3 });
      const serialized = shaderGraph.serialize(graph);
      expect(shaderGraph.serialize(shaderGraph.deserialize(serialized))).toBe(serialized);
      for (const target of ["glsl", "wgsl"] as const) expect(shaderGraph.compile(graph, target).fragment).toBeTruthy();
      const expr = shaderGraph.fromTslExpression(colorNode, { bindings: new Map([[input, "point"]]) });
      const compiled = shaderGraph.compile({
        version: 1, stage: "compute", workgroupSize: [1, 1, 1],
        nodes: [
          { id: "idx", op: "constant", type: "u32", value: 0 },
          { id: "point", op: "storageLoad", type: input === uv ? "vec2" : "vec3", resource: "source", inputs: ["idx"] },
          ...expr.nodes
        ],
        resources: [
          { name: "source", kind: "storage-buffer", type: input === uv ? "vec2" : "vec3", access: "read" },
          { name: "dest", kind: "storage-buffer", type: "vec3", access: "write" }
        ],
        statements: [{ op: "store", resource: "dest", index: "idx", value: expr.id }]
      }, "wgsl");
      expect(compiled.compute).toContain("@compute");
    });
  }
});
