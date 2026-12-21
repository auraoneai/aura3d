/**
 * A unit UV sphere glTF (48 x 24 segments, normals, TEXCOORD_0 and TEXCOORD_1, optional one-joint skin) whose one
 * material sets every texture of the requested physical extensions, each from its own 2 x 2 PNG so a test can tell
 * the slots apart.
 */
import { GltfBuilder, encodePng, type Rgba } from "../../../browser/parity-loading-gltf-fixtures";

/** The texture properties of each KHR extension, with the colour of the image that fills it. */
export const LOBE_TEXTURE_SLOTS: Readonly<Record<string, Readonly<Record<string, Rgba>>>> = {
  KHR_materials_clearcoat: { clearcoatTexture: [255, 0, 0, 255], clearcoatRoughnessTexture: [0, 128, 0, 255], clearcoatNormalTexture: [128, 128, 255, 255] },
  KHR_materials_sheen: { sheenColorTexture: [255, 64, 64, 255], sheenRoughnessTexture: [0, 0, 0, 128] },
  KHR_materials_iridescence: { iridescenceTexture: [255, 0, 0, 255], iridescenceThicknessTexture: [0, 200, 0, 255] },
  KHR_materials_anisotropy: { anisotropyTexture: [255, 128, 255, 255] },
  KHR_materials_specular: { specularTexture: [0, 0, 0, 200], specularColorTexture: [255, 128, 64, 255] },
  KHR_materials_transmission: { transmissionTexture: [200, 0, 0, 255] },
  KHR_materials_volume: { thicknessTexture: [0, 180, 0, 255] },
  KHR_materials_diffuse_transmission: { diffuseTransmissionTexture: [0, 0, 0, 180], diffuseTransmissionColorTexture: [255, 200, 128, 255] }
};

/** Scalar factors that make each extension active (a zero factor would let the renderer drop the lobe). */
const FACTORS: Readonly<Record<string, Record<string, unknown>>> = {
  KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.3 },
  KHR_materials_sheen: { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.5 },
  KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceIor: 1.3, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400 },
  KHR_materials_anisotropy: { anisotropyStrength: 0.8, anisotropyRotation: 0.3 },
  KHR_materials_specular: { specularFactor: 1, specularColorFactor: [1, 1, 1] },
  KHR_materials_transmission: { transmissionFactor: 1 },
  KHR_materials_volume: { thicknessFactor: 0.4, attenuationDistance: 0.5, attenuationColor: [1, 0.5, 0.5] },
  KHR_materials_diffuse_transmission: { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 1, 1] }
};

/**
 * `packed: true` makes every texture property reference one shared image and texture (index 0), as glTF exporters do
 * when they pack extension channels (clearcoat R + roughness G, sheen colour RGB + roughness A, ...) into one map.
 */
export function lobeTextureSphere(extensionNames: readonly string[], options: { readonly skinned?: boolean; readonly packed?: boolean } = {}): Buffer {
  const around = 48, down = 24;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let row = 0; row <= down; row += 1) {
    const polar = (row / down) * Math.PI;
    for (let column = 0; column <= around; column += 1) {
      const azimuth = (column / around) * 2 * Math.PI;
      positions.push(Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), Math.sin(polar) * Math.cos(azimuth));
      uvs.push(column / around, row / down);
    }
  }
  for (let row = 0; row < down; row += 1) for (let column = 0; column < around; column += 1) {
    const a = row * (around + 1) + column, b = a + around + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const builder = new GltfBuilder();
  const vertexCount = positions.length / 3;
  const attributes: Record<string, number> = {
    POSITION: builder.accessor(new Float32Array(positions), "VEC3", { minMax: true }),
    NORMAL: builder.accessor(new Float32Array(positions), "VEC3"),
    TEXCOORD_0: builder.accessor(new Float32Array(uvs), "VEC2"),
    TEXCOORD_1: builder.accessor(new Float32Array(uvs.map((value, index) => index % 2 ? 1 - value : value)), "VEC2")
  };
  if (options.skinned) {
    attributes.JOINTS_0 = builder.accessor(new Uint8Array(vertexCount * 4), "VEC4", { byteStride: 4 });
    attributes.WEIGHTS_0 = builder.accessor(new Float32Array(Array.from({ length: vertexCount }, () => [1, 0, 0, 0]).flat()), "VEC4");
  }
  const extensions: Record<string, unknown> = {};
  const textures: Record<string, unknown>[] = [];
  for (const name of extensionNames) {
    const slots = LOBE_TEXTURE_SLOTS[name];
    if (!slots) throw new Error(`no texture slots for ${name}`);
    const entry: Record<string, unknown> = { ...FACTORS[name] };
    let slotIndex = 0;
    for (const [property, color] of Object.entries(slots)) {
      if (options.packed) {
        if (textures.length === 0) textures.push({ source: builder.image(encodePng(2, 2, [[255, 200, 128, 220], [255, 200, 128, 220], [255, 200, 128, 220], [255, 200, 128, 220]]), "image/png") });
        entry[property] = { index: 0 };
        continue;
      }
      const image = builder.image(encodePng(2, 2, [color, color, color, color]), "image/png");
      textures.push({ source: image });
      entry[property] = { index: textures.length - 1, ...(slotIndex % 2 === 1 ? { texCoord: 1 } : {}) };
      slotIndex += 1;
    }
    extensions[name] = entry;
  }
  const inverseBind = builder.accessor(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), "MAT4");
  return builder.build({
    extensionsUsed: [...extensionNames],
    scenes: [{ nodes: options.skinned ? [0, 1] : [0] }],
    nodes: options.skinned ? [{ name: "Ball", mesh: 0, skin: 0 }, { name: "Joint" }] : [{ name: "Ball", mesh: 0 }],
    ...(options.skinned ? { skins: [{ joints: [1], inverseBindMatrices: inverseBind }] } : {}),
    meshes: [{ name: "BallMesh", primitives: [{ attributes, indices: builder.accessor(new Uint16Array(indices), "SCALAR"), material: 0 }] }],
    materials: [{ name: "Surface", pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.6, 1], metallicFactor: 0.2, roughnessFactor: 0.4 }, extensions }],
    textures
  });
}
