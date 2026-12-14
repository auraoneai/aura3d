import { describe, expect, it } from "vitest";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.instance";

describe("instance constructor migrations", () => {
  it("preserves geometry and material bindings and maps capacities in order", () => {
    expect(emitPort("InstancedMesh", "parts.geo, paint, 8")).toBe("instances.mesh(parts.geo, paint, 8)");
    expect(emitPort("BatchedMesh", "7, 99")).toBe("batched.mesh({ maxInstances: 7, maxVertices: 99, maxIndices: 198 })");
    expect(emitPort("BatchedMesh", "7, 99, undefined, mat")).toContain("maxIndices: 198, material: mat");
    expect(emitPort("BatchedMesh", "7, 99, 255, mat")).toContain("maxIndices: 255, material: mat");
  });

  it("declines custom layouts, invalid capacities, material arrays and side effects", () => {
    expect(emitPort("InstancedBufferGeometry", "")).toBeNull();
    for (const input of ["geo, mat, 0", "geo, [mat], 3", "getGeo(), mat, 2", "geo, mat, 3.4", "geo, mat, n++"]) {
      expect(emitPort("InstancedMesh", input)).toBeNull();
    }
    for (const input of ["0, 2", "1, 9007199254740991", "1, 2, -4", "1, 2, 3, [mat]", "1, 2, 3, mat, x"]) {
      expect(emitPort("BatchedMesh", input)).toBeNull();
    }
  });
});
