import { describe, expect, it } from "vitest";
import { createGLTFRenderResources } from "../../../packages/assets/src/GLTFRenderResources";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { FBXLoader } from "../../../packages/assets/src/loaders/FBXLoader";
import { USDLoader } from "../../../packages/assets/src/loaders/USDLoader";

/**
 * Two parts share one name. Part one is 10 wide and sits at z = 5; part two
 * is 7 tall and sits at z = 0. Only a load that keeps both parts has bounds
 * reaching x = 10, y = 7 and z = 5 at once: if the second part replaces the
 * first, x stops at 1 and z at 0.
 */
const FBX = `FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Part", "Mesh" {
  Vertices: *9 { a: 0,0,5,10,0,5,0,1,5 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
 }
 Geometry: 2, "Geometry::Part", "Mesh" {
  Vertices: *9 { a: 0,0,0,1,0,0,0,7,0 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
 }
 Model: 3, "Model::Part", "Mesh" { }
 Model: 4, "Model::Part", "Mesh" { }
}
Connections: {
 C: "OO", 1,3
 C: "OO", 2,4
}
`;
const USDA = `#usda 1.0
(
    metersPerUnit = 1
    upAxis = "Y"
)
def Xform "NodeA"
{
    def Mesh "Part"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 5), (10, 0, 5), (0, 1, 5)]
    }
}
def Xform "NodeB"
{
    def Mesh "Part"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 7, 0)]
    }
}
`;

describe("model parts that share a name", () => {
  it("FBX: two models named alike keep their own geometry", async () => {
    const loader = new FBXLoader();
    const asset = await loader.load({ url: `data:application/octet-stream,${encodeURIComponent(FBX)}`, type: "fbx" }, new LoadContext());
    const resources = await createGLTFRenderResources(asset, {});
    try {
      expect(asset.meshes.map((mesh) => mesh.name)).toEqual(["Part", "Part_1"]);
      expect(asset.meshes.map((mesh) => mesh.positions.length)).toEqual([3, 3]);
      expect(resources.renderableBindings).toHaveLength(2);
      expect(resources.bounds.min.map((value) => Math.round(value))).toEqual([0, 0, 0]);
      expect(resources.bounds.max.map((value) => Math.round(value))).toEqual([10, 7, 5]);
    } finally { resources.dispose(); loader.dispose(asset); }
  });

  it("USD: Mesh prims named alike under different parents keep their own geometry", async () => {
    const loader = new USDLoader();
    const asset = await loader.load({ url: `data:model/vnd.usda,${encodeURIComponent(USDA)}`, type: "usda" }, new LoadContext());
    const resources = await createGLTFRenderResources(asset, {});
    try {
      expect(asset.meshes.map((mesh) => mesh.name)).toEqual(["Part", "Part_1"]);
      expect(resources.renderableBindings).toHaveLength(2);
      expect(resources.bounds.min.map((value) => Math.round(value))).toEqual([0, 0, 0]);
      expect(resources.bounds.max.map((value) => Math.round(value))).toEqual([10, 7, 5]);
    } finally { resources.dispose(); loader.dispose(asset); }
  });
});
