import { describe, expect, it } from "vitest";
import { GLTFLoader, LoadContext, createGLTFRenderResources, type DecodedGLTFImage } from "@aura3d/assets";
import { addQuad, GltfBuilder, QUAD_UV_MIRRORED, solidPng, WHITE } from "../../browser/parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: the loader side of the physical material extensions. For each extension a
 * synthetic material sets every property the specification defines, with a different texture transform on each texture,
 * and the test checks that the value, the texture, its transform, its texture-coordinate set and its colour space reach
 * the runtime material. Expected defaults and colour spaces are the ones the extension specifications give.
 *
 * This covers what the loader hands to the renderer. How the renderer shades those values is checked in the browser.
 */
const imageDecoder = async (): Promise<DecodedGLTFImage> => ({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) });

/** Texture info number `n`: its own offset, scale and rotation, on TEXCOORD_1 when `set1`. */
const info = (n: number, set1 = false) => ({
  index: 0,
  ...(set1 ? { texCoord: 1 } : {}),
  extensions: { KHR_texture_transform: { offset: [n / 10, n / 20], scale: [1 + n, 2 + n], rotation: n / 4 } }
});

async function load(extensions: Record<string, unknown>, extra: Record<string, unknown> = {}, skinned = false) {
  const builder = new GltfBuilder();
  const { attributes, indices } = addQuad(builder, { uv1: QUAD_UV_MIRRORED, skinned });
  builder.image(solidPng(WHITE), "image/png");
  const document = builder.build({
    extensionsUsed: [...Object.keys(extensions), "KHR_texture_transform"],
    scenes: [{ nodes: skinned ? [0, 1] : [0] }],
    nodes: skinned ? [{ name: "Quad", mesh: 0, skin: 0 }, { name: "Joint" }] : [{ name: "Quad", mesh: 0 }],
    ...(skinned ? { skins: [{ joints: [1] }] } : {}),
    meshes: [{ name: "QuadMesh", primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: "Surface", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.5 }, extensions, ...extra }],
    textures: [{ source: 0 }]
  });
  const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${document.toString("base64")}`, format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, { imageDecoder });
  const material = skinned
    ? [...resources.materialLibrary.values()].find(entry => entry.shaderKey.includes("skinned"))!
    : resources.materialLibrary.get("Surface")!;
  expect(material).toBeDefined();
  const number = (name: string): number => material.getParameter(name) as number;
  const vector = (name: string): number[] => Array.from(material.getParameter(name) as ArrayLike<number>);
  /** The texture bound to `name`: its colour space, its transform parameters and the UV attribute it samples. */
  const slot = (name: string) => {
    const binding = material.getParameter(name) as { texture?: { colorSpace: string } | null } | undefined;
    return {
      bound: Boolean(binding?.texture),
      colorSpace: binding?.texture?.colorSpace,
      offset: vector(`${name}Offset`),
      scale: vector(`${name}Scale`),
      rotation: number(`${name}Rotation`),
      texCoord: number(`${name}TexCoord`)
    };
  };
  return { asset: asset.materials[0]!, resources, number, vector, slot };
}

/** What `info(n, set1)` must produce on the runtime material. */
const expected = (n: number, colorSpace: "srgb" | "linear", set1 = false) => ({
  bound: true, colorSpace, offset: [n / 10, n / 20], scale: [1 + n, 2 + n], rotation: n / 4, texCoord: set1 ? 1 : 0
});
const closeSlot = (actual: ReturnType<Awaited<ReturnType<typeof load>>["slot"]>, want: ReturnType<typeof expected>, label: string) => {
  expect(actual.bound, `${label} bound`).toBe(want.bound);
  expect(actual.colorSpace, `${label} colour space`).toBe(want.colorSpace);
  actual.offset.forEach((value, index) => expect(value, `${label} offset ${index}`).toBeCloseTo(want.offset[index]!, 6));
  actual.scale.forEach((value, index) => expect(value, `${label} scale ${index}`).toBeCloseTo(want.scale[index]!, 6));
  expect(actual.rotation, `${label} rotation`).toBeCloseTo(want.rotation, 6);
  expect(actual.texCoord, `${label} texCoord`).toBe(want.texCoord);
};
const close = (actual: readonly number[], want: readonly number[], label: string) => {
  expect(actual.length, label).toBeGreaterThanOrEqual(want.length);
  want.forEach((value, index) => expect(actual[index], `${label} ${index}`).toBeCloseTo(value, 6));
};

describe("glTF physical material extensions reach the runtime material", () => {
  it("keeps coat, backlight, anisotropy and film maps independent on a skinned primitive", async () => {
    const m = await load({
      KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: info(1), clearcoatRoughnessTexture: info(2, true), clearcoatNormalTexture: info(3) },
      KHR_materials_diffuse_transmission: { diffuseTransmissionFactor: 1, diffuseTransmissionTexture: info(4, true), diffuseTransmissionColorTexture: info(5) },
      KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceTexture: info(6, true), iridescenceThicknessTexture: info(7) },
      KHR_materials_anisotropy: { anisotropyStrength: 1, anisotropyTexture: info(8, true) }
    }, {}, true);
    try {
      ["clearcoat", "clearcoatRoughness", "clearcoatNormal", "diffuseTransmission", "diffuseTransmissionColor",
        "iridescence", "iridescenceThickness", "anisotropy"].forEach((name, index) => {
        closeSlot(m.slot(`u_${name}Texture`), expected(index + 1, index === 4 ? "srgb" : "linear", index % 2 === 1), name);
      });
    } finally { m.resources.dispose(); }
  });

  it("marks only archived specular RGB textures for linear alpha gloss conversion", async () => {
    const m = await load({ KHR_materials_pbrSpecularGlossiness: { glossinessFactor: 0.75, specularGlossinessTexture: info(2, true) } });
    try {
      expect(m.number("u_roughness")).toBe(0.25);
      expect(m.number("u_specularGlossinessMap")).toBe(1);
      closeSlot(m.slot("u_specularColorTexture"), expected(2, "srgb", true), "specularGlossiness");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_clearcoat: factor, roughness, and three textures", async () => {
    const m = await load({ KHR_materials_clearcoat: {
      clearcoatFactor: 0.8, clearcoatTexture: info(1), clearcoatRoughnessFactor: 0.3, clearcoatRoughnessTexture: info(2, true),
      clearcoatNormalTexture: { ...info(3), scale: 0.7 }
    } });
    try {
      expect(m.number("u_clearcoatFactor")).toBeCloseTo(0.8, 6);
      expect(m.number("u_clearcoatRoughnessFactor")).toBeCloseTo(0.3, 6);
      expect(m.number("u_clearcoatNormalScale")).toBeCloseTo(0.7, 6);
      closeSlot(m.slot("u_clearcoatTexture"), expected(1, "linear"), "clearcoatTexture");
      closeSlot(m.slot("u_clearcoatRoughnessTexture"), expected(2, "linear", true), "clearcoatRoughnessTexture");
      closeSlot(m.slot("u_clearcoatNormalTexture"), expected(3, "linear"), "clearcoatNormalTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_clearcoat defaults: factor 0, roughness 0", async () => {
    const m = await load({ KHR_materials_clearcoat: {} });
    try {
      expect(m.asset.clearcoat).toMatchObject({ factor: 0, roughnessFactor: 0 });
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_sheen: colour (sRGB texture) and roughness (linear texture)", async () => {
    const m = await load({ KHR_materials_sheen: {
      sheenColorFactor: [0.9, 0.5, 0.1], sheenColorTexture: info(1, true), sheenRoughnessFactor: 0.6, sheenRoughnessTexture: info(2)
    } });
    try {
      close(m.vector("u_sheenColorFactor"), [0.9, 0.5, 0.1], "sheenColorFactor");
      expect(m.number("u_sheenRoughnessFactor")).toBeCloseTo(0.6, 6);
      closeSlot(m.slot("u_sheenColorTexture"), expected(1, "srgb", true), "sheenColorTexture");
      closeSlot(m.slot("u_sheenRoughnessTexture"), expected(2, "linear"), "sheenRoughnessTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_sheen defaults: black colour, roughness 0", async () => {
    const m = await load({ KHR_materials_sheen: {} });
    try {
      expect(m.asset.sheen).toMatchObject({ colorFactor: [0, 0, 0], roughnessFactor: 0 });
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_specular: factor (linear texture) and colour (sRGB texture)", async () => {
    const m = await load({ KHR_materials_specular: {
      specularFactor: 0.4, specularTexture: info(1), specularColorFactor: [0.2, 0.6, 1], specularColorTexture: info(2, true)
    } });
    try {
      expect(m.number("u_specularFactor")).toBeCloseTo(0.4, 6);
      close(m.vector("u_specularColorFactor"), [0.2, 0.6, 1], "specularColorFactor");
      closeSlot(m.slot("u_specularTexture"), expected(1, "linear"), "specularTexture");
      closeSlot(m.slot("u_specularColorTexture"), expected(2, "srgb", true), "specularColorTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_specular defaults: factor 1, white colour", async () => {
    const m = await load({ KHR_materials_specular: {} });
    try {
      expect(m.asset.specular).toMatchObject({ factor: 1, colorFactor: [1, 1, 1] });
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_ior: the index of refraction, default 1.5", async () => {
    const custom = await load({ KHR_materials_ior: { ior: 1.33 } });
    try { expect(custom.number("u_ior")).toBeCloseTo(1.33, 6); } finally { custom.resources.dispose(); }
    const fallback = await load({ KHR_materials_ior: {} });
    try { expect(fallback.asset.ior).toBe(1.5); } finally { fallback.resources.dispose(); }
  });

  it("KHR_materials_transmission: factor and texture", async () => {
    const m = await load({ KHR_materials_transmission: { transmissionFactor: 0.75, transmissionTexture: info(1, true) } });
    try {
      expect(m.asset.transmission?.factor).toBeCloseTo(0.75, 6);
      closeSlot(m.slot("u_transmissionTexture"), expected(1, "linear", true), "transmissionTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_volume: thickness, attenuation distance and colour", async () => {
    const m = await load({
      KHR_materials_transmission: { transmissionFactor: 1 },
      KHR_materials_volume: { thicknessFactor: 0.5, thicknessTexture: info(1), attenuationDistance: 2.5, attenuationColor: [0.9, 0.3, 0.1] }
    });
    try {
      expect(m.number("u_volumeThicknessFactor")).toBeCloseTo(0.5, 6);
      expect(m.number("u_volumeAttenuationDistance")).toBeCloseTo(2.5, 6);
      close(m.vector("u_volumeAttenuationColor"), [0.9, 0.3, 0.1], "attenuationColor");
      closeSlot(m.slot("u_volumeThicknessTexture"), expected(1, "linear"), "thicknessTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_volume defaults: thickness 0, infinite attenuation distance, white colour", async () => {
    const m = await load({ KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_volume: {} });
    try {
      expect(m.asset.volume).toMatchObject({ thicknessFactor: 0, attenuationColor: [1, 1, 1] });
      expect(m.asset.volume!.attenuationDistance).toBe(Number.POSITIVE_INFINITY);
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_iridescence: factor, IOR, thickness range and two textures", async () => {
    const m = await load({ KHR_materials_iridescence: {
      iridescenceFactor: 0.9, iridescenceTexture: info(1), iridescenceIor: 1.8,
      iridescenceThicknessMinimum: 150, iridescenceThicknessMaximum: 600, iridescenceThicknessTexture: info(2, true)
    } });
    try {
      expect(m.number("u_iridescenceFactor")).toBeCloseTo(0.9, 6);
      expect(m.number("u_iridescenceIor")).toBeCloseTo(1.8, 6);
      expect(m.number("u_iridescenceThicknessMinimum")).toBeCloseTo(150, 6);
      expect(m.number("u_iridescenceThicknessMaximum")).toBeCloseTo(600, 6);
      closeSlot(m.slot("u_iridescenceTexture"), expected(1, "linear"), "iridescenceTexture");
      closeSlot(m.slot("u_iridescenceThicknessTexture"), expected(2, "linear", true), "iridescenceThicknessTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_iridescence defaults: factor 0, IOR 1.3, thickness 100 to 400 nm", async () => {
    const m = await load({ KHR_materials_iridescence: {} });
    try {
      expect(m.asset.iridescence).toMatchObject({ factor: 0, ior: 1.3, thicknessMinimum: 100, thicknessMaximum: 400 });
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_anisotropy: strength, rotation and texture", async () => {
    const m = await load({ KHR_materials_anisotropy: { anisotropyStrength: 0.7, anisotropyRotation: 1.1, anisotropyTexture: info(1, true) } });
    try {
      expect(m.number("u_anisotropyStrength")).toBeCloseTo(0.7, 6);
      expect(m.number("u_anisotropyRotation")).toBeCloseTo(1.1, 6);
      closeSlot(m.slot("u_anisotropyTexture"), expected(1, "linear", true), "anisotropyTexture");
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_anisotropy defaults: strength 0, rotation 0", async () => {
    const m = await load({ KHR_materials_anisotropy: {} });
    try {
      expect(m.asset.anisotropy).toMatchObject({ strength: 0, rotation: 0 });
    } finally { m.resources.dispose(); }
  });

  it("KHR_materials_dispersion: the dispersion value, default 0", async () => {
    const custom = await load({ KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_volume: { thicknessFactor: 1 }, KHR_materials_dispersion: { dispersion: 0.4 } });
    try { expect(custom.number("u_dispersion")).toBeCloseTo(0.4, 6); } finally { custom.resources.dispose(); }
    const fallback = await load({ KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_volume: { thicknessFactor: 1 }, KHR_materials_dispersion: {} });
    try { expect(fallback.asset.dispersion).toBe(0); } finally { fallback.resources.dispose(); }
  });
});

describe("transmission and skinned texture fidelity", () => {
  it.each([false, true])("preserves scalar pane color, roughness, and transmission with skinned=%s", async skinned => {
    const m = await load({ KHR_materials_transmission: { transmissionFactor: 0.875 } }, {
      pbrMetallicRoughness: { baseColorFactor: [1, 0.9, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.125 }
    }, skinned);
    try {
      expect(m.number("u_transmissionFactor")).toBe(0.875);
      expect(m.number("u_roughness")).toBe(0.125);
      close(m.vector("u_baseColor"), [1, 0.9, 0.8, 1], "pane");
    } finally { m.resources.dispose(); }
  });

  it("retains independent sheen, specular, thickness and bump slots on a moving skin", async () => {
    const m = await load({
      KHR_materials_specular: { specularTexture: info(1), specularColorTexture: info(2, true) },
      KHR_materials_sheen: { sheenColorFactor: [1, 1, 1], sheenColorTexture: info(3, true), sheenRoughnessTexture: info(4) },
      KHR_materials_transmission: { transmissionFactor: 1 },
      KHR_materials_volume: { thicknessFactor: 0.5, thicknessTexture: info(5, true) },
      EXT_materials_bump: { bumpFactor: 1, bumpTexture: info(6, true) }
    }, { normalTexture: info(7) }, true);
    try {
      ["specular", "specularColor", "sheenColor", "sheenRoughness", "volumeThickness", "bump", "normal"].forEach((slot, i) => {
        closeSlot(m.slot(`u_${slot}Texture`), expected(i + 1, slot.endsWith("Color") ? "srgb" : "linear", [1, 2, 4, 5].includes(i)), slot);
      });
    } finally { m.resources.dispose(); }
  });
});
