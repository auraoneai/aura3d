import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GLTFLoader, LoadContext, createGLTFRenderResources, inspectGLTFAsset, setMikkTSpaceLoader, type MikkTSpaceModule } from "@aura3d/assets";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { GltfBuilder, addQuad, QUAD_UV_FLIPPED, WHITE, solidPng } from "../../browser/parity-loading-gltf-fixtures";

const load = (doc: Buffer) => new GLTFLoader().load({
  url: `data:model/gltf+json;base64,${doc.toString("base64")}`, format: "gltf"
}, new LoadContext());
const imageDecoder = async () => ({ width: 1, height: 1, colorSpace: "srgb" as const, data: new Uint8Array(WHITE) });

function sparseFixture(indices?: number[], denseBase = false) {
  const builder = new GltfBuilder();
  const { attributes, indices: triangles } = addQuad(builder);
  const values = [1, 2, 3, 4, 5, 6];
  const base = new Float32Array(12);
  if (denseBase) base[0] = 7;
  if (!indices) { base.set(values.slice(0, 3), 3); base.set(values.slice(3), 9); }
  const pos = builder.accessor(base, "VEC3");
  if (indices) {
    const a = builder.accessors[pos]!;
    if (!denseBase) delete a.bufferView;
    const view = (index: number) => builder.accessors[index]!.bufferView;
    a.sparse = { count: indices.length,
      indices: { bufferView: view(builder.accessor(new Uint8Array(indices), "SCALAR")), componentType: 5121 },
      values: { bufferView: view(builder.accessor(new Float32Array(values), "VEC3")) } };
  }
  return builder.build({ scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { ...attributes, POSITION: pos }, indices: triangles, targets: [{ POSITION: pos }] }] }] });
}

function skinnedQuad(rgba = true) {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, { skinned: true, uv1: [0,1,1,1,1,0,1,1], uv2: QUAD_UV_FLIPPED, uv3: [1,0,0,0,0,1,1,1] });
  attributes.TEXCOORD_0 = builder.accessor(new Float32Array([0,0,1,0,1,1,1,0]), "VEC2");
  attributes.COLOR_0 = builder.accessor(new Uint8Array([32, 64, 128, 255].flatMap(c => rgba ? [c, 127, 255, c] : [c, 127, 255])),
    rgba ? "VEC4" : "VEC3", { normalized: true, byteStride: 4 });
  const delta = builder.accessor(new Float32Array([1,0,0, 2,0,0, 3,0,0, 4,0,0]), "VEC3");
  builder.image(solidPng(WHITE), "image/png");
  const tex = (texCoord: number) => ({ index: 0, texCoord });
  const variants = "KHR_materials_variants";
  return builder.build({
    extensionsUsed: [variants, "VENDOR_unused"], extensionsRequired: [variants],
    extensions: { [variants]: { variants: [{ name: "swap" }] } },
    scenes: [{ nodes: [0, 1] }], nodes: [{ name: "Quad", mesh: 0, skin: 0 }, { name: "Joint" }], skins: [{ joints: [1] }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0, targets: [{ POSITION: delta }],
      extensions: { [variants]: { mappings: [{ material: 1, variants: [0] }] } } }] }],
    materials: [0, 1].map(i => ({ name: "Mat" + i, alphaMode: "BLEND",
      pbrMetallicRoughness: { baseColorFactor: [0.5, 0.75, 1, 1], baseColorTexture: tex(i) },
      normalTexture: tex(1-i), occlusionTexture: tex(2+i), emissiveTexture: tex(3-i), emissiveFactor: [1,1,1] })),
    textures: [{ source: 0 }]
  });
}

describe("glTF sparse, tangent and draw fidelity", () => {
  afterEach(() => setMikkTSpaceLoader(undefined));
  it.each([false, true])("matches dense mesh and morph bytes with dense base %s", async base => {
    const mesh = (await load(sparseFixture([1,3], base))).meshes[0]!;
    const expected = (await load(sparseFixture(undefined, base))).meshes[0]!;
    for (const row of [mesh.positions, mesh.morphTargets[0]!.positions]) {
      expect(new Uint8Array(new Float32Array(row.flat()).buffer)).toEqual(new Uint8Array(new Float32Array(expected.positions.flat()).buffer));
    }
  });
  it.each([[1,1], [2,1], [1,4]])("rejects invalid sparse indices %i,%i", async (a,b) => {
    await expect(load(sparseFixture([a,b]))).rejects.toThrow(/strictly increasing|out of range/);
  });
  it("splits mirrored corners, remaps skin and morph rows, and keeps four UV selections after a variant switch", async () => {
    const asset = await load(skinnedQuad());
    const install = vi.fn(async () => createRequire(import.meta.url)("mikktspace") as MikkTSpaceModule);
    setMikkTSpaceLoader(install);
    expect(install).not.toHaveBeenCalled();
    const resources = await createGLTFRenderResources(asset, { imageDecoder, tangents: "generate" });
    try {
      expect(install).toHaveBeenCalledTimes(1);
      for (const variant of [null, "swap"]) {
        if (variant) expect(await resources.setMaterialVariant(variant)).toBe("applied");
        const vertices = resources.geometryLibrary.get("QuadMesh")!.vertexBuffer;
        expect(resources.tangentPaths?.get("QuadMesh")).toBe("mikktspace");
        expect(vertices.vertexCount).toBe(6);
        const firstSign = variant ? -1 : 1;
        for (const i of [0, 1, 2, 3, 4, 5]) {
          const tangent = vertices.getAttribute(i, "tangent");
          expect(tangent[3]).toBe(i < 3 ? firstSign : -firstSign);
          // Analytic +X and +Y axes of the two mirrored UV triangles.
          expect(tangent[i < 3 ? 0 : 1]).toBeGreaterThan(Math.cos(Math.PI / 180));
        }
        for (const attr of ["position","color","weights","joints","uv","uv1","uv2","uv3"] as const) {
          expect(vertices.getAttribute(4,attr)).toEqual(vertices.getAttribute(0,attr));
        }
        const positions = resources.morphTargetLibrary.get("QuadMesh")![0]!.positions;
        if (!positions) throw new Error("QuadMesh lost its position morph target");
        expect(positions[4]).toEqual(positions[0]);
        expect(positions[5]).toEqual(positions[2]);
        const report = inspectGLTFAsset(asset, resources);
        expect(report.extensionDraws).toMatchObject([
          { name: "KHR_materials_variants", required: true, parsed: true, draws: [{ bound: true, sampled: undefined }] },
          { name: "VENDOR_unused", required: false, parsed: false, draws: [] }
        ]);
        const draws = report.renderResources!.textureDraws;
        expect(draws.every(draw => draw.bound)).toBe(true);
        expect(["baseColor","normal","occlusion","emissive"].map(slot => draws.find(draw => draw.slot === slot)?.texCoord))
          .toEqual(variant ? [1,0,3,2] : [0,1,2,3]);
      }
    } finally { resources.dispose(); }
  });
  it("distinguishes unsubmitted, submitted and hidden draws from parsed extension support", async () => {
    const builder = new GltfBuilder();
    const primitive = addQuad(builder);
    builder.image(solidPng(WHITE), "image/png");
    const asset = await load(builder.build({
      extensionsUsed: ["KHR_materials_unlit", "KHR_materials_clearcoat", "VENDOR_unused"],
      extensionsRequired: ["KHR_materials_unlit"],
      scenes: [{ nodes: [0] }], nodes: [{ name: "Draw", mesh: 0 }],
      meshes: [{ name: "QuadMesh", primitives: [{ ...primitive, material: 0 }] }],
      materials: [{ name: "Mat", extensions: { KHR_materials_unlit: {}, KHR_materials_clearcoat: { clearcoatFactor: 1 } },
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }]
    }));
    const resources = await createGLTFRenderResources(asset, { imageDecoder });
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    try {
      const snapshot = () => inspectGLTFAsset(asset, resources).extensionDraws;
      expect(snapshot()).toMatchObject([
        { name: "KHR_materials_clearcoat", parsed: true, draws: [{ disabled: true, sampled: false }] },
        { name: "KHR_materials_unlit", parsed: true, required: true, draws: [{ bound: true, sampled: undefined }] },
        { name: "VENDOR_unused", parsed: false, draws: [] }
      ]);
      expect(renderer.render(resources.toRenderSource({ frustumCulling: false })).drawCalls).toBeGreaterThan(0);
      expect(snapshot()[1]!.draws[0]).toMatchObject({ bound: true, sampled: true, disabled: false });
      resources.scene.collectRenderables()[0]!.node.visible = false;
      expect(snapshot()[1]!.draws[0]).toMatchObject({ disabled: true, sampled: false });
    } finally { renderer.dispose(); resources.dispose(); }
  });
  it.each([false,true])("retains normalized vertex gradients and classifies untextured blend with RGBA %s", async rgba => {
    const doc = JSON.parse(skinnedQuad(rgba).toString());
    doc.materials = doc.materials.map(({ name }: { name: string }) => ({ name, alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [0.5,0.75,1,1] } }));
    const asset = await load(Buffer.from(JSON.stringify(doc)));
    setMikkTSpaceLoader(async () => { throw new Error("failed installation"); });
    const resources = await createGLTFRenderResources(asset, { imageDecoder, tangents: "generate" });
    try {
      const vertices = resources.geometryLibrary.get("QuadMesh")!.vertexBuffer;
      const material = resources.materialLibrary.get(resources.scene.collectRenderables()[0]!.renderable.material)!;
      expect(material.renderState.blend).toBe(rgba);
      expect(material.renderState.depthWrite).toBe(!rgba);
      for (const [index,c] of [32,64,128,255].entries()) {
        expect(vertices.getAttribute(index,"color").map(n => Math.round(255*n))).toEqual([c,127,255,rgba ? c : 255]);
      }
      expect(resources.tangentPaths?.get("QuadMesh")).toBe("legacy");
      expect(resources.loadIssues).toContainEqual(expect.objectContaining({ code: "tangent-generator-fallback", detail: expect.stringContaining("failed installation") }));
    } finally { resources.dispose(); }
  });
});
