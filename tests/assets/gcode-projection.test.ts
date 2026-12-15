import { expect, it } from "vitest";
import { createGLTFRenderResources } from "../../packages/assets/src/GLTFRenderResources";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { parseGCode, ScientificRenderableLoader } from "../../packages/assets/src/loaders/ScientificFormatLoaders";

const source = ";LAYER:0\nG0 X1\nG3 X0 Y1 I-1 J0 E1\n;LAYER:1\nG0 Z2\nG0 X5\nG1 X7.12345 E2";
const request = { url: "data:text/plain," + encodeURIComponent(source) };

it("projects independent travel and extrusion pairs for a two-layer arc route", async () => {
  const loader = new ScientificRenderableLoader("gcode", { arcTolerance: 0.01 });
  const asset = await loader.load(request, new LoadContext());
  try {
    const [travel, extrude] = asset.meshes;
    expect(asset.meshes.map((mesh) => mesh.topology)).toEqual(["lines", "lines"]);
    const resources = await createGLTFRenderResources(asset);
    try {
      for (const mesh of asset.meshes) expect(resources.geometryLibrary.get(mesh.name)).toBeDefined();
    } finally { resources.dispose(); }
    expect(asset.materials[travel!.materialIndex!]!.baseColorFactor).not.toEqual(asset.materials[extrude!.materialIndex!]!.baseColorFactor);
    expect(travel!.positions).toEqual([[0,0,0],[1,0,0], [0,1,0],[0,1,2], [0,1,2],[5,1,2]]);
    expect(extrude!.positions.length % 2).toBe(0);
    expect(extrude!.positions.at(-3)).toEqual([0,1,0]);
    expect(extrude!.positions.at(-2)).toEqual([5,1,2]);
    expect(extrude!.positions.at(-1)![0]).toBeCloseTo(7.12345, 4);
  } finally { loader.dispose(asset); }
  expect(asset.disposed).toBe(true);
});

it("selects a layer without changing the source or bypassing arc bounds", async () => {
  const loader = new ScientificRenderableLoader("gcode", { gcodeLayer: 1 });
  const asset = await loader.load(request, new LoadContext());
  try {
    expect(asset.meshes.map((mesh) => mesh.positions.length)).toEqual([4, 2]);
    expect(asset.scientific.kind === "toolpath" && asset.scientific.layers.includes(0)).toBe(true);
  } finally { loader.dispose(asset); }
  expect([...parseGCode("G1 X1 E1\nG0 Z1\nG1 X2 E2").layers]).toEqual([0,0,1]);
  expect(() => parseGCode(source, { arcTolerance: 0.001, maxOutputBytes: 122 })).toThrow(/ALLOCATION_LIMIT/);
  await expect(new ScientificRenderableLoader("gcode", { gcodeLayer: 2 }).load(request, new LoadContext())).rejects.toThrow(/selected layer/);
});
