import {createHash} from "node:crypto";
import {inflateSync} from "node:zlib";
import {afterEach, describe, expect, it, vi} from "vitest";
import {LoadContext} from "../../packages/assets/src/LoadContext";
import {parse3DS, parseVRML, TDSLoader, VRMLLoader} from "../../packages/assets/src/loaders/LegacySceneLoaders";

function chunk(id: number, ...pieces: Buffer[]) {
  const header = Buffer.alloc(6), body = Buffer.concat(pieces);
  header.writeUInt16LE(id);
  header.writeUInt32LE(body.length+6,2);
  return Buffer.concat([header,body]);
}
function floats(...values: number[]) {
  const buffer = Buffer.alloc(values.length*4);
  values.forEach((value,i) => buffer.writeFloatLE(value,4*i));
  return buffer;
}
function shorts(...values: number[]) {
  const buffer = Buffer.alloc(values.length*2);
  values.forEach((value,i) => buffer.writeUInt16LE(value,2*i));
  return buffer;
}
function drawing(scale = 1) {
  const label = Buffer.from("label\0");
  const material = chunk(0xafff,chunk(0xa000,label),
    chunk(0xa200,chunk(0xa300,Buffer.from("art\\label.png\0")),
      chunk(0xa354,floats(scale)),chunk(0xa356,floats(.5)),chunk(0xa358,floats(.25)),chunk(0xa35a,floats(.125))),
    chunk(0xa230,chunk(0xa300,Buffer.from("art/label.png\0"))));
  function object(x: number) {
    return chunk(0x4000,Buffer.from("item"+x+"\0"),chunk(0x4100,
      chunk(0x4160,floats(0,1,0, -1,0,0, 0,0,1, x,3,5)),
      chunk(0x4110,shorts(3),floats(0,0,0,1,0,0,0,0,1)),
      chunk(0x4120,shorts(1,0,1,2,0),chunk(0x4130,label,shorts(1,0))),
      chunk(0x4140,shorts(3),floats(0,0,1,0,0,1))));
  }
  return chunk(0x4d4d,chunk(0x3d3d,material,object(2),object(7)));
}
const quad = `#VRML V2.0 utf8
DEF first Transform { translation 2 1 3 children [
 DEF label Shape {
   appearance DEF front Appearance {
     material Material { emissiveColor .1 .2 .3 specularColor .3 .2 .1 transparency .25 shininess .5 }
     texture ImageTexture { url ["art/label.png"] repeatS FALSE }
     textureTransform TextureTransform { center .5 .5 rotation 1.5707963267948966 translation .25 0 scale .5 1 }
   }
   geometry IndexedFaceSet {
     coord Coordinate { point [0 0 0,1 0 0,1 1 0,0 1 0] }
     coordIndex [0 1 2 -1 0 2 3 -1]
     texCoord TextureCoordinate {point [0 0,1 0,1 1,0 1]}
     texCoordIndex [1 2 3 -1 0 2 3 -1]
     normal Normal { vector [0 0 2,0 1 0] }
     normalIndex [1 0] normalPerVertex FALSE
     color Color { color [1 0 0,0 1 0] } colorPerVertex FALSE
   }
 }
]}
DEF second Transform { translation 4 0 0 children [
  USE label DEF cube Shape { appearance USE front geometry Box { size 2 4 6 } }
] }`;
// 2 by 2 RGB, unfiltered scanlines. Red/green above blue/yellow.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM////ZwAAHu8E/KPItPcAAAAASUVORK5CYII=","base64");
const root = "https://test.invalid/scenes/";
function transport(document: Buffer | string) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("data:")) return original(url,init);
    calls.push(url);
    if (url === root+"art/label.png") return new Response(new Uint8Array(png));
    if (url === root+"file") return new Response(new Uint8Array(Buffer.from(document)));
    throw new Error("Unexpected dependency " + url);
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
describe("native textured scenes", () => {
  it("converts both 3DS local frames, and loads shared diffuse and height maps once", async () => {
    const bytes = drawing(.5);
    const scene = parse3DS(bytes);
    const nodes = scene.gltf.nodes as {matrix: number[]}[];
    expect(nodes.map(({matrix:m}) => [m[0]+m[12],m[1]+m[13],m[2]+m[14]])).toEqual([[2,5,-4],[7,5,-4]]);
    expect(scene.dependencies).toEqual(["art/label.png"]);
    const calls = transport(bytes), loader = new TDSLoader();
    const asset = await loader.load({url:root+"file"},new LoadContext());
    expect(asset.materials[0].baseColorTexture?.transform).toMatchObject({scale:[.5,-.5],offset:[.25,.875]});
    expect(asset.materials[0].bump?.texture?.image).toBe(0);
    const bytesRGB = Buffer.from(new Uint8Array(asset.images[0].data!));
    const rows = inflateSync(bytesRGB.subarray(41,41+bytesRGB.readUInt32BE(33)));
    const transform = asset.materials[0].baseColorTexture!.transform!;
    const pixels = asset.meshes[0].texcoords!.map(([u,v]) => {
      const x = Math.floor(2*(transform.offset[0]+u*transform.scale[0]));
      const y = Math.floor(2*(transform.offset[1]+v*transform.scale[1]));
      return [...rows.subarray(y*7+1+x*3,y*7+4+x*3)];
    });
    expect(pixels).toEqual([[0,0,255],[255,255,0],[255,0,0]]);
    expect(calls).toEqual([root+"file",root+"art/label.png"]);
    loader.dispose(asset);
    expect(asset.disposed).toBe(true);
    expect(() => parse3DS(drawing(NaN))).toThrow(/LEGACY_NUMBER/);
  });
  it("retains VRML groups, split corners, pivoted UVs and PBR material properties", async () => {
    const nodes = parseVRML(quad).gltf.nodes as {name:string}[];
    expect(nodes.map(n => n.name)).toEqual(["first","label","second","label","cube"]);
    const calls = transport(quad), loader = new VRMLLoader();
    const asset = await loader.load({url:root+"file"},new LoadContext());
    expect(calls).toEqual([root+"file",root+"art/label.png"]);
    expect(asset.meshes[0].texcoords).toEqual([[1,0],[1,1],[0,1],[0,0],[1,1],[0,1]]);
    expect(asset.meshes[0].normals).toEqual([[0,1,0],[0,1,0],[0,1,0],[0,0,1],[0,0,1],[0,0,1]]);
    expect(asset.meshes[1].texcoords).toEqual(asset.meshes[0].texcoords);
    expect(asset.meshes[2].positions).toHaveLength(24);
    expect(asset.meshes[2].indices).toHaveLength(36);
    const mat = asset.materials[0];
    expect(mat.baseColorTexture?.transform).toMatchObject({rotation:-Math.PI/2,scale:[.5,-1],offset:[1.25,.75]});
    expect(mat.emissiveFactor).toEqual([.1,.2,.3]);
    expect(mat.specular?.colorFactor).toEqual([.3,.2,.1]);
    expect(mat.alphaMode).toBe("BLEND");
    expect(mat.roughnessFactor).toBeCloseTo(Math.sqrt(2/66));
    loader.dispose(asset);
  });
  it("bounds malformed corner indices and texture dependencies",async () => {
    expect(() => parseVRML(quad.replace("normalIndex [1 0]","normalIndex [2 0]"))).toThrow(/VRML_INDEX/);
    expect(() => parseVRML(quad.replace("[1 2 3 -1 0 2 3 -1]","[0 1 2]"))).toThrow(/VRML_INDEX/);
    expect(() => parseVRML(quad.replace("art/label.png","file:///tmp/image"))).toThrow(/TEXTURE_PATH/);
    transport(quad);
    await expect(new VRMLLoader({maxDependencyBytes:8}).load({url:root+"file"},new LoadContext())).rejects.toThrow(/byte/i);
  });
  it("enforces document-scoped image integrity before fetching",async () => {
    const calls = transport(quad);
    const integrity = {version:1 as const,digest:createHash("sha256").update(quad).digest("hex"),requireDependencies:true};
    await expect(new VRMLLoader().load({url:root+"file",integrity},new LoadContext())).rejects.toThrow(/integrity/i);
    expect(calls).toEqual([root+"file"]);
  });
  it.each(["Sphere","Cylinder","Cone"])("generates bounded %s geometry",kind => {
    const input = "#VRML V2.0 utf8\nShape { geometry "+kind+" {} }";
    expect(parseVRML(input).diagnostics).toEqual([]);
    expect(() => parseVRML(input,{maxTriangles:1})).toThrow(/LIMIT/);
  });
});
