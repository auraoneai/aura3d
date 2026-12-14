import { describe, expect, it } from "vitest";
import { emitPort, ports } from "../../../packages/aura3d-cli/src/migrate-three/ports.geo";
import { importedGeometry } from "../../../packages/engine/src/agent-api/geometry/ImportedGeometry";

describe("r187 fixed-layout geometry migration", () => {
  it("targets real named geometry tools and preserves defaults inside a call", () => {
    for (const port of Object.values(ports)) {
      expect(port.engineImportFrom).toBe("@aura3d/engine/geometry-tools");
      expect(importedGeometry).toHaveProperty(port.target.split(".")[1]!, expect.any(Function));
    }
    expect(emitPort("TorusGeometry", ".5, undefined, 8, 12, 1.5, -0.2, 3e0"))
      .toBe("importedGeometry.torus(.5, undefined, 8, 12, 1.5, -0.2, 3e0)");
    expect(emitPort("SphereGeometry", "")).toBe("importedGeometry.sphere()");
    expect(emitPort("PolyhedronGeometry", "positions, indices")).toBe("importedGeometry.polyhedron(positions, indices)");
  });

  it("rejects unsupported parameters and calls without dropping expressions", () => {
    for (const [name, args] of [
      ["BoxGeometry", "2, 3, readDepth()"], ["SphereGeometry", "1, 3.4"],
      ["PlaneGeometry", "1, 1, 0"], ["CapsuleGeometry", "1, -1"],
      ["CylinderGeometry", "1, 1, 1, 3, 1, 1"], ["CylinderGeometry", "0, 0"],
      ["TorusGeometry", "1e999"], ["TorusKnotGeometry", "1, 1, 8, 6, 0"],
      ["LatheGeometry", "profile()"], ["PolyhedronGeometry", "coords"],
      ["TetrahedronGeometry", "1, 0, 2"], ["BufferGeometry", ""], ["constructor", ""]
    ] as const) expect(emitPort(name, args)).toBeNull();
  });

  it("keeps material numbers even if the top or both cylinder caps are absent", () => {
    expect(importedGeometry.cylinder(0, 1, 2, 4, 2).groups).toEqual([
      { start: 0, count: 36, materialIndex: 0 },
      { start: 36, count: 12, materialIndex: 2 }
    ]);
    expect(importedGeometry.cylinder(1, 1, 1, 4, 2, true).groups).toEqual([{ start: 0, count: 48, materialIndex: 0 }]);
    expect(importedGeometry.box().groups?.map(g => g.materialIndex)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("preserves the XY plane orientation and selects wide indices at the restart sentinel", () => {
    expect(importedGeometry.plane().positions).toEqual(new Float32Array([
      -0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0
    ]));
    expect(importedGeometry.plane().indices).toEqual(new Uint16Array([0, 2, 1, 2, 3, 1]));
    expect(importedGeometry.plane(1, 1, 255, 255).indices).toBeInstanceOf(Uint32Array);
  });

  it("retains unindexed triangles and rejects bad source indices", () => {
    const solid = importedGeometry.icosahedron(1, 2);
    expect(solid.positions).toHaveLength(20 * 9 * 9);
    expect(solid.indices).toHaveLength(0);
    expect(() => importedGeometry.polyhedron([1, 0, 0], [0, 1, 2])).toThrow(RangeError);
  });
});
