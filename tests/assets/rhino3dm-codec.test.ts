import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { createRhino3dmDecoder, parseRhinoArchive, RhinoLoader, type RhinoTextureMap } from "../../packages/assets/src/loaders/RhinoLoader";

const textures: RhinoTextureMap = new Map([["tile.png", {
  mime: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwOvHrPwAGGAL0qf28EQAAAABJRU5ErkJggg==","base64")
}]]);
const header = Buffer.from("3D Geometry File Format       80");

it("loads the optional codec only after validation and reports missing module", async () => {
  let attempts = 0;
  const decoder = createRhino3dmDecoder(async () => { attempts++; throw new Error("not installed"); });
  await expect(parseRhinoArchive(header.subarray(0,3), decoder)).rejects.toMatchObject({code:"RHINO_TRUNCATED_HEADER"});
  expect(attempts).toBe(0);
  await expect(parseRhinoArchive(header, decoder)).rejects.toMatchObject({code:"RHINO_DECODER_REQUIRED"});
  expect(attempts).toBe(1);
});

it("admits only mapped Rhino texture bytes and releases rejected geometry once", async () => {
  let released = 0;
  const decoder = { decode: () => ({
    document: { metersPerUnit: 1, materials: [{textureReferences:["tile.png", "secret/path"]}],
      objects:[{ materialIndex:0, mesh:{ positions:[[0,0,0],[1,0,0],[0,1,0]], faces:[[0,1,2]], texcoords:[[0,0],[1,0],[0,1]] } }] } as const,
    release: () => { released++; }
  }) };
  const parsed = await parseRhinoArchive(header,decoder,{textures});
  expect(parsed.rhino.diagnostics.filter(d=>d.code==="RHINO_UNSUPPORTED_TEXTURE")).toHaveLength(1);
  expect(JSON.stringify(parsed)).not.toContain("secret");
  expect(released).toBe(1);
  await expect(parseRhinoArchive(header,decoder,{textures,limits:{maxVertices:2}})).rejects.toMatchObject({code:"RHINO_GEOMETRY_LIMIT"});
  expect(released).toBe(2);
});

// Optional real WASM test, runnable with rhino3dm installed in the host app or
// RHINO3DM_MODULE pointing to a separate install. No binary archive in source.
const load = createRequire(import.meta.url);
let modulePath: string | undefined;
try { modulePath = load.resolve(process.env.RHINO3DM_MODULE ?? "rhino3dm"); } catch { /* optional */ }
it.runIf(modulePath)("decodes two mapped 3DM block instances at their authored millimeter bounds", async () => {
  const r = await load(modulePath!)();
  const d = new r.File3dm(), mesh = new r.Mesh(), material = new r.Material(), attributes = new r.ObjectAttributes();
  material.name = "tile";
  material.setBitmapTextureFilename("tile.png");
  attributes.materialIndex = d.materials().add(material);
  attributes.materialSource = r.ObjectMaterialSource.MaterialFromObject;
  for (const [x,y] of [[0,0],[1,0],[0,1]]) {
    mesh.vertices().add(x,y,0);
    mesh.textureCoordinates().add(x,y);
  }
  mesh.faces().addTriFace(0,1,2);
  const definitions = d.instanceDefinitions();
  const block = definitions.get(definitions.add("unit","","","",[0,0,0],[mesh],[attributes]));
  for (const dx of [10,20]) d.objects().addInstanceObject(new r.InstanceReference(block.id,r.Transform.translationXYZ(dx,0,0)),new r.ObjectAttributes());
  const bytes = d.toByteArray();
  d.delete();
  let loads = 0, releases = 0;
  const decoder = createRhino3dmDecoder(async () => {
    loads++;
    return { UnitSystem:r.UnitSystem, File3dm:{fromByteArray(data: Uint8Array) {
      const doc = r.File3dm.fromByteArray(data);
      const dispose = doc.delete;
      doc.delete = function(this: unknown) { if (this === doc) releases++; dispose.call(this); };
      return doc;
    }} };
  });
  const parsed = await parseRhinoArchive(bytes,decoder,{textures});
  expect(parsed.rhino.metersPerUnit).toBe(.001);
  expect(releases).toBe(1);
  const gltf = JSON.parse(decodeURIComponent(parsed.gltfUrl.split(",")[1]!));
  expect(gltf.meshes).toHaveLength(1);
  const position = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
  for (const [i,dx] of [10,20].entries()) {
    const group = gltf.nodes[gltf.nodes[0].children[i]];
    expect(gltf.nodes[group.children[0]].mesh).toBe(0);
    expect(group.matrix[12]+position.min[0]).toBeCloseTo(dx,5);
    expect(group.matrix[12]+position.max[0]).toBeCloseTo(dx+1,5);
  }
  const loader = new RhinoLoader({decoder,textures});
  const asset = await loader.load({url:"data:application/octet-stream;base64,"+Buffer.from(bytes).toString("base64"),type:"3dm"},new LoadContext());
  expect(asset.materials[0]!.baseColorTexture).toBeDefined();
  expect(asset.images).toHaveLength(1);
  expect(loads).toBe(1);
  expect(releases).toBe(2);
  loader.dispose(asset);
  loader.dispose(asset);
  expect(asset.disposed).toBe(true);
  expect(releases).toBe(2);
});
