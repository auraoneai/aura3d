import { describe, expect, it } from "vitest";
import { GLTFLoader, LoadContext, createGLTFRenderResources, type DecodedGLTFImage } from "@aura3d/assets";
import { QUAD_UV, QUAD_UV_FLIPPED, QUAD_UV_MIRRORED, addQuad, GltfBuilder, solidPng, texturedQuad, WHITE, type QuadOptions } from "../../browser/parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: which glTF texture-coordinate sets reach the two UV attributes of render geometry,
 * and which attribute each texture of a material samples. The documents are synthetic (built in this file).
 */
const imageDecoder = async (): Promise<DecodedGLTFImage> => ({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) });

async function load(document: Buffer) {
  const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${document.toString("base64")}`, format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, { imageDecoder });
  const geometry = resources.geometryLibrary.get("QuadMesh")!;
  const read = (semantic: "uv" | "uv1"): number[] | undefined => {
    if (!geometry.vertexBuffer.format.hasAttribute(semantic)) return undefined;
    const buffer = geometry.getAttributeBuffer(semantic);
    return [0, 1, 2, 3].flatMap((index) => [...buffer.getAttribute(index, semantic)]);
  };
  return {
    resources,
    uv: read("uv"),
    uv1: read("uv1"),
    parameter: (name: string) => resources.materialLibrary.get("Textured")!.getParameter(name),
    diagnostics: resources.materialFidelityDiagnostics.filter((diagnostic) => diagnostic.issue === "unsupported-texcoord-set")
      .map(({ slot, texCoord, renderedTexCoord }) => ({ slot, texCoord, renderedTexCoord }))
  };
}

/** A lit quad whose emissive map, and optionally occlusion map, name a texture-coordinate set. */
function litQuad(emissiveSet: number, quad: QuadOptions, occlusionSet?: number): Buffer {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, quad);
  builder.image(solidPng(WHITE), "image/png");
  return builder.build({
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quad", mesh: 0 }],
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{
      name: "Textured",
      pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1] },
      emissiveFactor: [1, 1, 1],
      emissiveTexture: { index: 0, texCoord: emissiveSet },
      ...(occlusionSet === undefined ? {} : { occlusionTexture: { index: 0, texCoord: occlusionSet } })
    }],
    textures: [{ source: 0 }]
  });
}

describe("glTF texture-coordinate sets in render resources", () => {
  it("keeps TEXCOORD_0 and TEXCOORD_1 on the two UV attributes for a material that samples set 1", async () => {
    const loaded = await load(litQuad(1, { uv1: QUAD_UV_MIRRORED }));
    try {
      expect(loaded.uv).toEqual([...QUAD_UV]);
      expect(loaded.uv1).toEqual([...QUAD_UV_MIRRORED]);
      expect(loaded.parameter("u_emissiveTextureTexCoord")).toBe(1);
      expect(loaded.diagnostics).toEqual([]);
    } finally {
      loaded.resources.dispose();
    }
  });

  it("carries TEXCOORD_2 on the second UV attribute when it is the further set a material samples", async () => {
    const loaded = await load(litQuad(2, { uv1: QUAD_UV_FLIPPED, uv2: QUAD_UV_MIRRORED }));
    try {
      expect(loaded.uv).toEqual([...QUAD_UV]);
      expect(loaded.uv1).toEqual([...QUAD_UV_MIRRORED]);
      expect(loaded.parameter("u_emissiveTextureTexCoord")).toBe(1);
      expect(loaded.diagnostics).toEqual([]);
    } finally {
      loaded.resources.dispose();
    }
  });

  it("carries TEXCOORD_3 on the second UV attribute when it is the further set a material samples", async () => {
    const loaded = await load(litQuad(3, { uv1: QUAD_UV_FLIPPED, uv2: QUAD_UV_FLIPPED, uv3: QUAD_UV_MIRRORED }));
    try {
      expect(loaded.uv1).toEqual([...QUAD_UV_MIRRORED]);
      expect(loaded.parameter("u_emissiveTextureTexCoord")).toBe(1);
      expect(loaded.diagnostics).toEqual([]);
    } finally {
      loaded.resources.dispose();
    }
  });

  it("reports the texture that needs a second further set and draws it from TEXCOORD_0", async () => {
    const loaded = await load(litQuad(1, { uv1: QUAD_UV_MIRRORED, uv2: QUAD_UV_FLIPPED }, 2));
    try {
      expect(loaded.uv1).toEqual([...QUAD_UV_MIRRORED]);
      expect(loaded.parameter("u_emissiveTextureTexCoord")).toBe(1);
      expect(loaded.parameter("u_occlusionTextureTexCoord")).toBe(0);
      expect(loaded.diagnostics).toEqual([{ slot: "occlusion", texCoord: 2, renderedTexCoord: 0 }]);
    } finally {
      loaded.resources.dispose();
    }
  });

  it("draws an unlit base colour texture from the set it names, through texCoord and through KHR_texture_transform", async () => {
    for (const info of [{ texCoord: 1 }, { extensions: { KHR_texture_transform: { texCoord: 1 } } }]) {
      const loaded = await load(texturedQuad({ slot: "unlit", info, quad: { uv1: QUAD_UV_MIRRORED } }));
      try {
        // The unlit shader samples the first UV attribute only, so the named set is placed there.
        expect(loaded.uv, JSON.stringify(info)).toEqual([...QUAD_UV_MIRRORED]);
        expect(loaded.diagnostics, JSON.stringify(info)).toEqual([]);
      } finally {
        loaded.resources.dispose();
      }
    }
  });

  it("leaves an unlit texture on TEXCOORD_0 untouched", async () => {
    const loaded = await load(texturedQuad({ slot: "unlit", quad: { uv1: QUAD_UV_MIRRORED } }));
    try {
      expect(loaded.uv).toEqual([...QUAD_UV]);
      expect(loaded.diagnostics).toEqual([]);
    } finally {
      loaded.resources.dispose();
    }
  });
});
