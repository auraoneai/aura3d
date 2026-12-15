/** glTF textureInfo path, shader slot and resolved material field path. */
export const animatedTextureSlots = [
  ["pbrMetallicRoughness/baseColorTexture", "baseColor", "baseColorTexture"],
  ["pbrMetallicRoughness/metallicRoughnessTexture", "metallicRoughness", "metallicRoughnessTexture"],
  ["normalTexture", "normal", "normalTexture"],
  ["occlusionTexture", "occlusion", "occlusionTexture"],
  ["emissiveTexture", "emissive", "emissiveTexture"],
  ["extensions/KHR_materials_clearcoat/clearcoatTexture", "clearcoat", "clearcoat.texture"],
  ["extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture", "clearcoatRoughness", "clearcoat.roughnessTexture"],
  ["extensions/KHR_materials_clearcoat/clearcoatNormalTexture", "clearcoatNormal", "clearcoat.normalTexture"],
  ["extensions/KHR_materials_diffuse_roughness/diffuseRoughnessTexture", "diffuseRoughness", "diffuseRoughness.texture"],
  ["extensions/EXT_materials_bump/bumpTexture", "bump", "bump.texture"],
  ["extensions/KHR_materials_transmission/transmissionTexture", "transmission", "transmission.texture"],
  ["extensions/KHR_materials_diffuse_transmission/diffuseTransmissionTexture", "diffuseTransmission", "diffuseTransmission.texture"],
  ["extensions/KHR_materials_diffuse_transmission/diffuseTransmissionColorTexture", "diffuseTransmissionColor", "diffuseTransmission.colorTexture"],
  ["extensions/KHR_materials_volume/thicknessTexture", "volumeThickness", "volume.thicknessTexture"],
  ["extensions/KHR_materials_specular/specularTexture", "specular", "specular.texture"],
  ["extensions/KHR_materials_specular/specularColorTexture", "specularColor", "specular.colorTexture"],
  ["extensions/KHR_materials_sheen/sheenColorTexture", "sheenColor", "sheen.colorTexture"],
  ["extensions/KHR_materials_sheen/sheenRoughnessTexture", "sheenRoughness", "sheen.roughnessTexture"],
  ["extensions/KHR_materials_anisotropy/anisotropyTexture", "anisotropy", "anisotropy.texture"],
  ["extensions/KHR_materials_iridescence/iridescenceTexture", "iridescence", "iridescence.texture"],
  ["extensions/KHR_materials_iridescence/iridescenceThicknessTexture", "iridescenceThickness", "iridescence.thicknessTexture"]
] as const;

export function animatedTextureInfo(material: unknown, slot: typeof animatedTextureSlots[number][1], source = false): unknown {
  const entry = animatedTextureSlots.find((item) => item[1] === slot);
  if (!entry) return undefined;
  let value = material;
  for (const key of source ? entry[0].split("/") : entry[2].split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = Reflect.get(value, key);
  }
  return value;
}
