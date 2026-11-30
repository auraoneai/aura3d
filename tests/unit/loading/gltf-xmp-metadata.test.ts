import { describe, expect, it } from "vitest";
import { GLTFLoader, LoadContext, getGLTFExtensionSupport, readGLTFXmpMetadata } from "@aura3d/assets";
import { addQuad, GltfBuilder, unlitColor } from "../../browser/parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: `KHR_xmp_json_ld`. A synthetic document carries two packets, written as the
 * extension's specification shows them; the asset references the first and a material and a node the second.
 */
const DC = "http://purl.org/dc/elements/1.1/";
const FILE_PACKET = { "@context": { dc: DC, xmpRights: "http://ns.adobe.com/xap/1.0/rights/" }, "dc:title": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en", "@value": "Chair" } }, "dc:creator": { "@list": ["Ada"] }, "xmpRights:Marked": true };
const PART_PACKET = { "@context": { dc: DC }, "dc:description": "Seat fabric", "dc:rights": "CC-BY-4.0" };

function document(options: { declare?: boolean; required?: boolean; packets?: unknown; assetPacket?: unknown; materialPacket?: unknown } = {}): string {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder);
  const reference = (packet: unknown) => ({ KHR_xmp_json_ld: { packet } });
  const used = ["KHR_materials_unlit", ...(options.declare === false ? [] : ["KHR_xmp_json_ld"])];
  const json = JSON.parse(builder.build({
    extensionsUsed: used,
    ...(options.required ? { extensionsRequired: ["KHR_xmp_json_ld"] } : {}),
    extensions: { KHR_xmp_json_ld: { packets: options.packets === undefined ? [FILE_PACKET, PART_PACKET] : options.packets } },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Seat", mesh: 0, extensions: reference(1) }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "Fabric", ...unlitColor([1, 1, 1, 1]), extensions: { KHR_materials_unlit: {}, ...reference(options.materialPacket ?? 1) } }]
  }).toString("utf8")) as { asset: Record<string, unknown> };
  json.asset = { ...json.asset, extensions: reference(options.assetPacket ?? 0) };
  return `data:model/gltf+json;base64,${Buffer.from(JSON.stringify(json)).toString("base64")}`;
}

const load = (url: string) => new GLTFLoader().load({ url, format: "gltf" }, new LoadContext());

describe("glTF KHR_xmp_json_ld metadata", () => {
  it("exposes the packets and the objects that reference them on the loaded asset", async () => {
    const asset = await load(document());
    const xmp = asset.xmpMetadata!;
    expect(xmp.packets).toEqual([FILE_PACKET, PART_PACKET]);
    expect(xmp.forAsset()).toEqual(FILE_PACKET);
    expect(xmp.forAsset()?.["dc:creator"]).toEqual({ "@list": ["Ada"] });
    expect(xmp.for("material", 0)).toEqual(PART_PACKET);
    expect(xmp.for("node", 0)?.["dc:rights"]).toBe("CC-BY-4.0");
    expect(xmp.for("mesh", 0)).toBeUndefined();
    expect(xmp.references).toEqual([
      { kind: "asset", index: 0, packet: 0 },
      { kind: "node", index: 0, name: "Seat", packet: 1 },
      { kind: "material", index: 0, name: "Fabric", packet: 1 }
    ]);
  });

  it("returns copies that cannot be changed", async () => {
    const xmp = (await load(document())).xmpMetadata!;
    expect(Object.isFrozen(xmp.packets)).toBe(true);
    expect(Object.isFrozen(xmp.packets[0])).toBe(true);
    expect(Object.isFrozen(xmp.packets[0]!["dc:creator"])).toBe(true);
  });

  it("loads a document that lists the extension as required, and still draws its mesh", async () => {
    const asset = await load(document({ required: true }));
    expect(asset.xmpMetadata?.packets).toHaveLength(2);
    expect(asset.meshes).toHaveLength(1);
    expect(asset.loaderDiagnostics.unsupportedExtensions).not.toContain("KHR_xmp_json_ld");
  });

  it("is listed as a supported extension", () => {
    expect(getGLTFExtensionSupport("KHR_xmp_json_ld")).toMatchObject({ status: "runtime-supported", parseSupport: "supported", requiredAccepted: true });
  });

  it("is absent for a document without packets", async () => {
    const builder = new GltfBuilder();
    const { attributes, indices } = addQuad(builder);
    const plain = builder.build({ scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes, indices }] }] });
    expect((await load(`data:model/gltf+json;base64,${plain.toString("base64")}`)).xmpMetadata).toBeUndefined();
    expect(readGLTFXmpMetadata({})).toBeUndefined();
  });

  it("rejects a reference to a packet that does not exist, naming the object", async () => {
    await expect(load(document({ materialPacket: 5 }))).rejects.toThrow(/material 0 references missing KHR_xmp_json_ld packet 5/);
    await expect(load(document({ assetPacket: -1 }))).rejects.toThrow(/asset 0 KHR_xmp_json_ld\.packet must be a non-negative integer/);
    await expect(load(document({ packets: "none" }))).rejects.toThrow(/KHR_xmp_json_ld\.packets must be an array/);
    await expect(load(document({ packets: [FILE_PACKET, 7] }))).rejects.toThrow(/packet 1 must be an object/);
  });
});

describe("legacy glTF 1.0 binary container (KHR_binary_glTF)", () => {
  it("is rejected with an error that names the container version", async () => {
    // glTF 1.0 binary: container version 1, a content length and a content format instead of chunks.
    const content = Buffer.from(JSON.stringify({ extensionsUsed: ["KHR_binary_glTF"], scene: "defaultScene", scenes: { defaultScene: { nodes: [] } } }));
    const padded = Buffer.alloc(Math.ceil(content.length / 4) * 4, 0x20);
    content.copy(padded);
    const glb = Buffer.alloc(20 + padded.length);
    glb.writeUInt32LE(0x46546c67, 0);
    glb.writeUInt32LE(1, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(padded.length, 12);
    glb.writeUInt32LE(0, 16);
    padded.copy(glb, 20);
    await expect(new GLTFLoader().load({ url: `data:model/gltf-binary;base64,${glb.toString("base64")}`, format: "glb" }, new LoadContext()))
      .rejects.toThrow("Unsupported GLB version: 1");
  });
});
