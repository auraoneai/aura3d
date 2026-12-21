import { describe, expect, it } from "vitest";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { FBXLoader, parseFBX } from "../../../packages/assets/src/loaders/FBXLoader";

/**
 * A quad (two triangles after triangulation) written from the FBX layer
 * element description: `Colors` holds RGBA values, `MappingInformationType`
 * says what one entry belongs to, and `ReferenceInformationType` says whether
 * `ColorIndex` selects the entry.
 */
function quad(colorLayer: string, extraLayer = ""): string {
  return `FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Quad", "Mesh" {
  Vertices: *12 { a: 0,0,0, 1,0,0, 1,1,0, 0,1,0 }
  PolygonVertexIndex: *4 { a: 0,1,2,-4 }
${colorLayer}${extraLayer}
 }
 Model: 2, "Model::Quad", "Mesh" { }
}
Connections: { C: "OO", 1,2 }
`;
}
const dataUrl = (source: string): string => `data:application/octet-stream,${encodeURIComponent(source)}`;

async function colorsByPosition(source: string): Promise<Map<string, readonly number[]>> {
  const loader = new FBXLoader();
  const asset = await loader.load({ url: dataUrl(source), type: "fbx" }, new LoadContext());
  try {
    const mesh = asset.meshes[0]!;
    expect(mesh.colors).toHaveLength(mesh.positions.length);
    const result = new Map<string, readonly number[]>();
    mesh.positions.forEach((position, index) => result.set(position.slice(0, 2).join(","), mesh.colors[index]!.map((value) => Math.round(value * 100) / 100)));
    return result;
  } finally { loader.dispose(asset); }
}

describe("FBX vertex colours", () => {
  it("reads per-corner colours selected through ColorIndex", async () => {
    const colors = await colorsByPosition(quad(`  LayerElementColor: 0 {
   MappingInformationType: "ByPolygonVertex"
   ReferenceInformationType: "IndexToDirect"
   Colors: *12 { a: 1,0,0,1, 0,1,0,1, 0,0,1,0.5 }
   ColorIndex: *4 { a: 0,1,2,1 }
  }`));
    // Corners 0..3 use entries 0, 1, 2, 1: red, green, half-transparent blue, green.
    expect(Object.fromEntries(colors)).toEqual({ "0,0": [1, 0, 0, 1], "1,0": [0, 1, 0, 1], "1,1": [0, 0, 1, 0.5], "0,1": [0, 1, 0, 1] });
  });

  it("reads colours stored per control point, and one colour for the whole mesh", async () => {
    const perVertex = await colorsByPosition(quad(`  LayerElementColor: 0 {
   MappingInformationType: "ByVertice"
   ReferenceInformationType: "Direct"
   Colors: *16 { a: 1,0,0,1, 0,1,0,1, 0,0,1,1, 1,1,0,1 }
  }`));
    expect(Object.fromEntries(perVertex)).toEqual({ "0,0": [1, 0, 0, 1], "1,0": [0, 1, 0, 1], "1,1": [0, 0, 1, 1], "0,1": [1, 1, 0, 1] });
    const allSame = await colorsByPosition(quad(`  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *4 { a: 0.25,0.5,0.75,1 }
  }`));
    expect([...allSame.values()]).toEqual([[0.25, 0.5, 0.75, 1], [0.25, 0.5, 0.75, 1], [0.25, 0.5, 0.75, 1], [0.25, 0.5, 0.75, 1]]);
  });

  it("writes COLOR_0 only when the geometry has a colour layer, and clamps values to [0, 1]", async () => {
    const plain = await parseFBX(quad(""));
    expect(Object.keys((plain.gltf.meshes as { primitives: { attributes: Record<string, number> }[] }[])[0]!.primitives[0]!.attributes).sort()).toEqual(["NORMAL", "POSITION"]);
    const colored = await parseFBX(quad(`  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *4 { a: 2,-1,0.5,1 }
  }`));
    expect(Object.keys((colored.gltf.meshes as { primitives: { attributes: Record<string, number> }[] }[])[0]!.primitives[0]!.attributes).sort()).toEqual(["COLOR_0", "NORMAL", "POSITION"]);
    const clamped = await colorsByPosition(quad(`  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *4 { a: 2,-1,0.5,1 }
  }`));
    expect(clamped.get("0,0")).toEqual([1, 0, 0.5, 1]);
  });

  it("keeps a second colour set as COLOR_1 and rejects malformed colour layers", async () => {
    const layerText = `  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *4 { a: 1,1,1,1 }
  }
`;
    const two = await parseFBX(quad(layerText, layerText.replace("LayerElementColor: 0", "LayerElementColor: 1")));
    expect(two.diagnostics).toEqual([]);
    expect(Object.keys((two.gltf.meshes as { primitives: { attributes: Record<string, number> }[] }[])[0]!.primitives[0]!.attributes)).toContain("COLOR_1");
    expect(two.extraVertexColors).toHaveLength(1);
    // Three components is not an RGBA entry.
    await expect(parseFBX(quad(`  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *3 { a: 1,1,1 }
  }`))).rejects.toThrow(/FBX_INVALID_LAYER/);
    // An index past the end of Colors.
    await expect(parseFBX(quad(`  LayerElementColor: 0 {
   MappingInformationType: "ByPolygonVertex"
   ReferenceInformationType: "IndexToDirect"
   Colors: *4 { a: 1,1,1,1 }
   ColorIndex: *4 { a: 0,0,0,3 }
  }`))).rejects.toThrow(/FBX_INVALID_LAYER/);
  });
});
