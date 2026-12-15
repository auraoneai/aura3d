import { describe, expect, it } from "vitest";
import type { AuraExportScene } from "../../../packages/assets/src/exporters/ExportContext";
import { exportOBJ } from "../../../packages/assets/src/exporters/OBJExporter";
import { exportPLY } from "../../../packages/assets/src/exporters/PLYExporter";
import { exportSTL } from "../../../packages/assets/src/exporters/STLExporter";
import { OBJLoader } from "../../../packages/assets/src/OBJLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { parsePLY, parseSTL } from "../../../packages/assets/src/loaders/MeshFormatLoaders";

const triangle = { POSITION: { itemSize: 3 as const, values: [0, 0, 0, 3, 0, 0, 0, 3, 0] } };
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const instances = {
  transforms: [
    0, 2, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 4, 0, 0, 1,
    0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 8, 0, 0, 1
  ],
  colors: [1, 0, 0, 0.5, 0, 1, 0, 1]
};
const scene: AuraExportScene = {
  roots: [0], nodes: [{ translation: [2, 5, 0], children: [1] }, { name: "tile", mesh: 0, instances }],
  meshes: [{ primitives: [{ attributes: triangle, material: 0 }] }],
  materials: [{ name: "paint", baseColor: [0.5, 0.25, 1, 1] }]
};
const bytes = (data: Blob | Uint8Array) => {
  if (!(data instanceof Uint8Array)) throw new Error("expected byte output");
  return data;
};
const text = (data: Blob | Uint8Array) => new TextDecoder().decode(bytes(data));

describe("static geometry instance snapshots", () => {
  it("reopens two rotated OBJ parts with distinct material assignments and transformed centroids", async () => {
    const output = exportOBJ(scene);
    const loader = new OBJLoader();
    const library = text(output.dependencies[0]!.data);
    expect(text(output.data).match(/^o .+$/gm)).toEqual(["o tile-0", "o tile-1"]);
    const asset = await loader.load({
      type: "obj", url: `data:model/obj;base64,${Buffer.from(bytes(output.data)).toString("base64")}`,
      materialLibraries: { "materials.mtl": library }
    }, new LoadContext());
    try {
      expect(asset.meshes).toHaveLength(2);
      const assigned = asset.meshes.map(mesh => asset.materials[mesh.materialIndex!]!);
      expect(assigned.map(m => m.sourceName ?? m.name)).toEqual(["paint_tint_1", "paint_tint_2"]);
      expect(assigned.map(m => m.baseColorFactor)).toEqual([[0.5, 0, 0, 0.5], [0, 0.25, 0, 1]]);
      // OBJ imports can share a vertex pool. Only indexed vertices belong to each part.
      const centroids = asset.meshes.map(mesh => {
        const vertices = Array.from(mesh.indices!, i => mesh.positions[i]!);
        return [0, 1, 2].map(c => vertices.reduce((sum, p) => sum + p[c]!, 0) / vertices.length);
      });
      expect(centroids).toEqual([[5, 7, 0], [11, 4, 0]]);
    } finally { loader.dispose(asset); }
  });

  it("retains one safely named shared texture dependency on both MTL variants", () => {
    const output = exportOBJ({ ...scene, materials: [{ baseColorTexture: "paint map.png" }], dependencies: [{ name: "paint map.png", data: new Uint8Array([1, 2, 3]) }] });
    const loader = new OBJLoader();
    const names = loader.inspect(text(output.data)).materialNames;
    const materials = loader.inspectMaterialLibrary(text(output.dependencies[0]!.data), "https://example.org/materials.mtl");
    expect(output.dependencies).toHaveLength(2);
    expect(names).toHaveLength(2);
    for (const name of names) expect(materials.find(m => m.name === name)?.textureReferences).toEqual([output.dependencies[1]!.name]);
  });

  it.each(["ascii", "binary_little_endian", "binary_big_endian"] as const)("reopens mixed %s PLY with tinted RGBA and inverse transpose normals", format => {
    const output = exportPLY({ ...scene, meshes: [{ primitives: [
      { attributes: { ...triangle, NORMAL: { itemSize: 3, values: [1,1,0, 1,1,0, 1,1,0] },
        COLOR_0: { itemSize: 4, values: new Uint8Array([51,102,255,204, 255,255,255,255, 255,255,255,255]), normalized: true } } },
      { mode: "lines", attributes: { POSITION: { itemSize: 3, values: [0,0,0, 1,0,0] } }, indices: [0, 1] },
      { mode: "points", attributes: triangle, indices: [2] }
    ] }] }, { format });
    const mesh = parsePLY(bytes(output.data));
    expect(mesh.format).toBe(format);
    expect([mesh.elements.vertex!.count, mesh.elements.edge!.count, mesh.elements.face!.count]).toEqual([12, 2, 2]);
    expect([...mesh.indices]).toEqual([0, 1, 2, 6, 7, 8]);
    expect(mesh.colors?.slice(0, 4)).toEqual(new Float32Array([0.2, 0, 0, 0.4]));
    expect(mesh.colors?.slice(24, 28)).toEqual(new Float32Array([0, 0.4, 0, 0.8]));
    expect(mesh.colors?.slice(12, 16)).toEqual(new Float32Array([1, 0, 0, 0.5]));
    expect(mesh.normals?.[0]).toBeCloseTo(-2 / Math.sqrt(5), 6);
    expect(mesh.normals?.[1]).toBeCloseTo(1 / Math.sqrt(5), 6);
  });

  it.each([true, false])("bakes skin after node morph overrides, mirrors facets and converts units, binary=%s", binary => {
    const posed: AuraExportScene = {
      roots: [0, 1], metersPerUnit: 0.01,
      nodes: [{ mesh: 0, skin: 0, weights: [0.5], instances: { transforms: [...identity, -1,0,0,0, 0,1,0,0, 0,0,1,0, 9,0,0,1] } },
        { scale: [1, 1, 2], translation: [0, 0, 1] }],
      skins: [{ joints: [1] }],
      meshes: [{ weights: [0], primitives: [{
        attributes: { ...triangle, JOINTS_0: { itemSize: 4, values: new Uint8Array(12) }, WEIGHTS_0: { itemSize: 4, values: [1,0,0,0, 1,0,0,0, 1,0,0,0] } },
        targets: [{ POSITION: { itemSize: 3, values: [0,0,2, 0,0,2, 0,0,2] } }]
      }] }]
    };
    const mesh = parseSTL(bytes(exportSTL(posed, { binary, outputMetersPerUnit: 0.001 }).data));
    expect(mesh.indices.length).toBe(6);
    expect([...mesh.positions]).toEqual([0,0,30, 30,0,30, 0,30,30, 90,0,30, 90,30,30, 60,0,30]);
    expect(mesh.normals?.[2]).toBe(1);
    expect(mesh.normals?.[11]).toBe(1);
    expect(() => exportSTL(posed, { maxTriangles: 1 })).toThrow(/triangle limit/);
  });

  it("rejects malformed instance streams and enforces limits on expanded counts", () => {
    for (const write of [exportOBJ, exportPLY, exportSTL]) {
      expect(() => write({ ...scene, nodes: [{ mesh: 0, instances: { ...instances, colors: [1] } }] })).toThrow(/RGBA/);
      expect(() => write({ ...scene, nodes: [{ mesh: 0, instances: { transforms: [...identity, NaN] } }] })).toThrow(/instance matrices/);
    }
    expect(() => exportOBJ(scene, { maxVertices: 5 })).toThrow(/maxVertices/);
    expect(() => exportPLY(scene, { maxVertices: 5 })).toThrow(/vertex limit/);
  });
});
