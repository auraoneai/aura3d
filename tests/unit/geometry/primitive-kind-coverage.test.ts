import { describe, expect, it } from "vitest";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import type { AuraBuiltinPrimitive, AuraPrimitiveParams } from "../../../packages/engine/src/agent-api/nodes/types";
import { createPrimitiveGeometry } from "../../../packages/rendering/src/geometry/Primitives";

const shape = [[0,0],[1,0],[1,1],[0,1]];
const cases: Record<AuraBuiltinPrimitive, AuraPrimitiveParams> = {
  box: { materialGroups: true }, sphere: { phiStart: 1 }, plane: { orientation: "xy" },
  cylinder: { thetaLength: 3 }, capsule: { heightSegments: 3 }, torus: { arc: 3 },
  cone: { radius: 0.7 }, circle: { thetaSegments: 10 }, ring: { innerRadius: 0.4 },
  tube: { path: [[0,0,0],[0,0,4]] }, lathe: { points: [[1,0],[1,2]], segments: 6 },
  extrude: { shape, path: [[0,0,0],[0,0,4]], bevelEnabled: false, uvGenerator: ({ uv }) => uv },
  shape: { shape, curveSegments: 8 }, torusKnot: { p: 2 }, polyhedron: { detail: 1 },
  roundedBox: { radius: 0.1 }
};
describe("primitive builder and generator coverage", () => {
  it.each(Object.keys(cases) as AuraBuiltinPrimitive[])("builds %s and reports unused parameters", kind => {
    const node = primitives[kind]({ params: cases[kind] }).toJSON();
    const geometry = createPrimitiveGeometry(kind, node.params, { primitiveSegments: "full" });
    expect(geometry.vertexBuffer.vertexCount).toBeGreaterThan(0);
    geometry.dispose();
    if (kind === "extrude") {
      expect(node.params!.path).toBeUndefined();
      expect(node.params!.extrudePath).toEqual(cases.extrude.path);
    }
    const params = { ...cases[kind], unknownParam: 1 };
    expect(() => primitives[kind]({ params })).toThrow(expect.objectContaining({
      code: "invalid-primitive-params", message: expect.stringContaining("unknownParam")
    }));
  });
});
